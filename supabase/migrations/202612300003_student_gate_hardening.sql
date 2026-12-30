-- Student gate hardening (P0 #4, 30 Dec 2026). Apply BEFORE deploying the
-- matching app code: the verification route calls the RPCs below and fails
-- closed (503) if they are missing — it never falls back to the old
-- non-atomic path.
--
-- What this does:
--  1. normalized_email (lowercase, plus-tag stripped; dots kept — see
--     canonicalStudentEmail in lib/student-verification.ts) + a partial
--     unique index: one verified inbox -> one account.
--  2. student_free_month_claims: one free month per inbox, ever. The row
--     deliberately has NO foreign key to auth.users and survives account
--     deletion (tombstone), so delete+rejoin with the same inbox can
--     re-verify and pay €24 but cannot mint a second free month.
--     Retention is fraud prevention; privacy copy must disclose it.
--     Claims are seeded only from safe-domain rows with EVIDENCE the
--     free period was actually granted: verified rows, and expired rows
--     with verified_at set (they were verified once). Earliest grant
--     per inbox wins, so a consumed free month cannot be re-minted by
--     re-verifying after expiry. Rejected and pending rows are NEVER
--     seeded (wave-2 QA P2): their free date may be carried over from
--     a previous inbox and the inbox was never proven, so seeding
--     would squat that inbox's tombstone and its real owner could
--     never claim the free month. Same for expired rows without
--     verified_at (pending carry-overs). Confirming creates the claim
--     via the RPC instead.
--     (Accounts deleted before this migration left no row to seed
--     from; nothing can recover those tombstones.)
--  3. student_code_sends: per-account AND per-target-inbox send caps
--     (inbox bombing across many accounts). Pruned after 30 days.
--  4. Atomic start/confirm RPCs: row locks + advisory locks, attempt
--     budget that resending does NOT reset (5/code, 15/rolling 24h),
--     confirm bound to user+email+code_hash+expiry in one transaction —
--     a start/confirm race can no longer verify an unproven email.
--  5. Legacy fake-domain demotion (H1/H2): verified/pending rows whose
--     stored domain fails today's gate (explicit restricted academic
--     SLDs + known-institution list, mirrored from
--     lib/student-verification.ts) are demoted to 'expired' BEFORE any
--     date backfill and are excluded from claim seeding, so a pre-fix
--     fakeuniversity.com / fake.edu.de verification does not survive
--     with fresh dates.
--     Demotion also neutralizes the free period (a future
--     free_semester_ends_at is truncated to now(); a past date is kept
--     as the spent marker), and the same truncation sweeps
--     expired/rejected rows on unsafe domains and un-normalizable
--     rows, so a free period obtained via a fake domain cannot survive
--     re-verification on a real inbox — and clearing the date instead
--     would reopen minting on a different inbox, so it is never
--     cleared. Entitlement points also re-validate the stored domain
--     in code, so this is belt-and-braces, not the only line.
--     MANUAL STEP: run the
--     pre-flight below first; if a row about to be demoted is a genuine
--     manually-verified institution, add its domain to
--     KNOWN_INSTITUTION_DOMAINS in code AND the array below before
--     applying — otherwise it will be demoted and must re-verify.
--  6. Inbox takeover after expiry (H8): email_taken only blocks on an
--     ACTIVE (unexpired) verified row; expired verified rows for the
--     same inbox are demoted on start/confirm touch, freeing the unique
--     index. The free-month claim tombstone still applies, so takeover
--     never mints a second free month.
--  7. Legacy backfill, fail closed: verified rows with null expires_at
--     get verified_at/created_at + 12 months; null free_semester_ends_at
--     gets +6 months (the semester those rows were promised — new grants
--     are 1 month, old promises are kept, not extended). Duplicate
--     verified inboxes: earliest verification keeps the tier, later rows
--     are demoted to 'expired' with their free period neutralized the
--     same way (they can re-verify only once the earlier account
--     releases the inbox, and the claim still blocks a new free month
--     on this or any other inbox). Verified rows whose email cannot be
--     normalized are demoted and neutralized likewise.
--
-- Pre-flight (run manually, record counts before applying; these run
-- BEFORE the migration, so they use university_email — normalized_email
-- does not exist yet):
--   select status, count(*) from public.student_verifications
--    group by status order by 1;
--   select count(*) from public.student_verifications
--    where status = 'verified'
--      and (expires_at is null or free_semester_ends_at is null);
--   -- Free-period holders by status. Only verified / expired-with-
--   -- verified_at rows seed a tombstone (safe domain); rejected and
--   -- unproven rows never do. Unsafe/junk future dates are
--   -- neutralized — eyeball the count:
--   select status, count(*) from public.student_verifications
--    where free_semester_ends_at is not null group by status order by 1;
--   -- Domain inventory: eyeball EVERY domain against the gate (.edu,
--   -- a restricted academic SLD pair, or a known institution). Any
--   -- domain you cannot vouch for will be demoted:
--   select lower(split_part(trim(university_email), '@', 2)) as domain,
--          status, count(*)
--     from public.student_verifications
--    where status in ('verified', 'pending')
--    group by 1, 2 order by 1, 2;
--   -- Demotion superset: rows failing .edu AND the exact 51 restricted
--   -- SLD pairs (regex copied verbatim from the demotion below — do
--   -- not widen it to (ac|edu).<cc>: edu.jp / ac.au / edu.kr etc. are
--   -- NOT restricted pairs, ARE demoted, and a widened regex hides
--   -- them). Known-institution rows on plain ccTLDs also appear here;
--   -- eyeball each against KNOWN_INSTITUTION_DOMAINS. Anything left
--   -- is a legacy fake that will be demoted + neutralized:
--   select user_id, university_email, status, verified_at
--     from (select *,
--                  lower(split_part(trim(university_email), '@', 2))
--                    as domain
--             from public.student_verifications) s
--    where status in ('verified', 'pending')
--      and domain not like '%.edu'
--      and domain !~ '\.(ac\.ae|ac\.at|ac\.cr|ac\.fj|ac\.id|ac\.il|ac\.in|ac\.ir|ac\.jp|ac\.ke|ac\.kr|ac\.lk|ac\.nz|ac\.th|ac\.uk|ac\.za|edu\.ar|edu\.au|edu\.bd|edu\.bo|edu\.br|edu\.cl|edu\.cn|edu\.co|edu\.do|edu\.ec|edu\.eg|edu\.gh|edu\.gt|edu\.hk|edu\.hn|edu\.in|edu\.mx|edu\.my|edu\.ng|edu\.ni|edu\.np|edu\.pa|edu\.pe|edu\.pg|edu\.ph|edu\.pk|edu\.pl|edu\.py|edu\.sa|edu\.sg|edu\.sv|edu\.tr|edu\.tw|edu\.uy|edu\.vn)$'
--    order by verified_at;
--   -- Junk-normalization rows, main cases (+tag@domain, multi-@,
--   -- broken domain; the guard also rejects dot-broken/oversized
--   -- addresses): verified ones are demoted + neutralized, none
--   -- seeds a claim:
--   select status, count(*) from public.student_verifications
--    where length(trim(university_email))
--            - length(replace(trim(university_email), '@', '')) <> 1
--       or split_part(split_part(trim(university_email), '@', 1),
--                     '+', 1) = ''
--       or split_part(trim(university_email), '@', 2) not like '%.%'
--    group by status order by 1;
--   select lower(split_part(split_part(trim(university_email),'@',1),'+',1))
--          || '@' || lower(split_part(trim(university_email),'@',2))
--          as inbox, count(*)
--     from public.student_verifications where status = 'verified'
--    group by 1 having count(*) > 1;
-- At apply time the demotion notice count must be <= the superset row
-- count above, and every demoted domain must already have been
-- eyeballed in the inventory. A surprise domain = stop, do not apply.

alter table public.student_verifications
  add column if not exists normalized_email text,
  add column if not exists attempt_window_started_at timestamptz,
  add column if not exists attempts_in_window integer not null default 0;

-- Backfill normalized_email for every row with a plausible address.
-- Junk guard mirrors classifyUniversityEmail/isValidLocalPart/
-- isValidDomain in lib/student-verification.ts: exactly one @, trimmed
-- + lowercased, non-empty local base before any plus-tag (+tag@domain
-- must NOT normalize to '@domain' and seed a junk claim / occupy the
-- unique index), no leading/trailing/double dots in the local part,
-- well-formed domain labels with an alphabetic TLD. Rows failing the
-- guard keep normalized_email null: verified ones are demoted below,
-- none of them seeds a claim.
with parsed as (
  select user_id,
         lower(trim(university_email, E' \t\n\r\f\v')) as email,
         split_part(lower(trim(university_email, E' \t\n\r\f\v')),
                    '@', 1) as local_part,
         split_part(lower(trim(university_email, E' \t\n\r\f\v')),
                    '@', 2) as domain
    from public.student_verifications
   where normalized_email is null
)
update public.student_verifications v
   set normalized_email = split_part(p.local_part, '+', 1) || '@' || p.domain
  from parsed p
 where v.user_id = p.user_id
   and length(p.email) <= 254
   and length(p.email) - length(replace(p.email, '@', '')) = 1
   and length(p.local_part) between 1 and 64
   and p.local_part ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+$'
   and split_part(p.local_part, '+', 1) <> ''
   and position('+' in p.local_part) <> 1
   and position('+' in p.local_part) <> length(p.local_part)
   and p.local_part not like '.%'
   and p.local_part not like '%.'
   and p.local_part not like '%..%'
   and length(p.domain) <= 253
   and p.domain !~ '[^.]{64,}'
   and p.domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
   and p.domain ~ '\.[a-z]{2,}$';

-- Free-month claims / tombstones. No FK on user_id on purpose. Created
-- before the demotion block below because claim seeding runs inside it
-- (one copy of the safe-domain predicate serves seeding + demotion).
create table if not exists public.student_free_month_claims (
  normalized_email text primary key,
  user_id uuid,
  free_until timestamptz not null,
  claimed_at timestamptz not null default now()
);
alter table public.student_free_month_claims enable row level security;
revoke all on public.student_free_month_claims from anon, authenticated, public;
grant select, insert, update, delete
  on public.student_free_month_claims to service_role;

-- H1/H2 legacy fake-domain demotion + claim seeding + neutralization,
-- in one statement so the safe-domain predicate exists exactly once.
-- Safe domain = .edu, an institution
-- label under a registry-restricted academic SLD, or a known institution
-- domain / subdomain of one. The two lists mirror
-- RESTRICTED_ACADEMIC_SLDS + KNOWN_INSTITUTION_DOMAINS in
-- lib/student-verification.ts (generated from code 2026-12-30; change
-- both together). Runs before the date backfill below. Three actions
-- share the one `safe` predicate (data-modifying CTEs, same snapshot;
-- the two updates touch disjoint row sets):
--  seed:       a claim for every safe-domain inbox with evidence a
--              free period was granted — verified, or expired with
--              verified_at (D3). Never rejected/pending/unproven.
--              D3 DECIDED (Arlo, 2026-12-30, Aziz fix-everything
--              directive): wave-2 QA position adopted over the earlier
--              F7/runbook draft. A rejected row never proved ownership
--              of its inbox, and a free date carried on it may originate
--              from a different inbox — seeding a claim from it would
--              squat the real owner's tombstone. Rejected rows keep
--              their date on the row only (unsafe-domain ones are
--              neutralized below); if that same account later proves
--              the inbox via confirm, any existing claim still wins.
--              Both seed passes and the date backfill are clamped so a
--              corrupt future verified_at cannot mint a grant dated
--              beyond now() + 6 months.
--  demote:     verified/pending rows on unsafe domains -> 'expired',
--              future free period truncated to now() (D4).
--  neutralize: expired/rejected rows on unsafe domains and
--              un-normalizable rows of any status keep their status
--              but lose any future free period the same way (D4), so
--              it cannot be carried into a later re-verification.
do $$
declare
  seeded integer;
  demoted integer;
  neutralized integer;
begin
  with safe as (
    select v.user_id
      from public.student_verifications v
     where v.normalized_email is not null
       and (
         split_part(v.normalized_email, '@', 2) like '%.edu'
         or split_part(v.normalized_email, '@', 2) ~ '\.(ac\.ae|ac\.at|ac\.cr|ac\.fj|ac\.id|ac\.il|ac\.in|ac\.ir|ac\.jp|ac\.ke|ac\.kr|ac\.lk|ac\.nz|ac\.th|ac\.uk|ac\.za|edu\.ar|edu\.au|edu\.bd|edu\.bo|edu\.br|edu\.cl|edu\.cn|edu\.co|edu\.do|edu\.ec|edu\.eg|edu\.gh|edu\.gt|edu\.hk|edu\.hn|edu\.in|edu\.mx|edu\.my|edu\.ng|edu\.ni|edu\.np|edu\.pa|edu\.pe|edu\.pg|edu\.ph|edu\.pk|edu\.pl|edu\.py|edu\.sa|edu\.sg|edu\.sv|edu\.tr|edu\.tw|edu\.uy|edu\.vn)$'
         or exists (
           select 1
             from unnest(array[
        'aalto.fi', 'aau.dk', 'abo.fi', 'aegean.gr', 'artun.ee', 'ase.ro', 'atu.ie', 'au.dk',
        'aueb.gr', 'auth.gr', 'avans.nl', 'bauhaus-uni-weimar.de', 'bfh.ch', 'bg.ac.rs', 'bme.hu',
        'bth.se', 'cbs.dk', 'cergy.fr', 'ceu.edu', 'chalmers.se', 'comillas.edu', 'cuni.cz',
        'cut.ac.cy', 'cvut.cz', 'dcu.ie', 'deusto.es', 'dtu.dk', 'du.lv', 'du.se', 'duth.gr',
        'eamt.ee', 'eava.ee', 'ebs.ee', 'eek.ee', 'ehu.eus', 'elte.hu', 'emu.ee', 'epfl.ch',
        'ethz.ch', 'euas.ee', 'euc.ac.cy', 'eur.nl', 'euroakadeemia.ee', 'fau.de',
        'fernuni-hagen.de', 'fh-aachen.de', 'fhnw.ch', 'fontys.nl', 'fu-berlin.de', 'gu.se',
        'h-da.de', 'haaga-helia.fi', 'han.nl', 'haw-hamburg.de', 'hb.se', 'helsinki.fi', 'hhs.se',
        'hi.is', 'hig.se', 'hkr.se', 'hs-furtwangen.de', 'hs-hannover.de', 'hs-karlsruhe.de',
        'hs-mannheim.de', 'hs-osnabrueck.de', 'hslu.ch', 'htw-berlin.de', 'hu-berlin.de', 'hua.gr',
        'hv.se', 'hva.nl', 'hvl.no', 'hwr-berlin.de', 'inn.no', 'ionio.gr', 'iscte-iul.pt',
        'itu.dk', 'jyu.fi', 'kaitseakadeemia.ee', 'kau.se', 'kg.ac.rs', 'kth.se', 'ktu.lt',
        'ku.dk', 'ku.lt', 'kuleuven.be', 'laurea.fi', 'lbhi.is', 'lbtu.lv', 'leidenuniv.nl',
        'lennuakadeemia.ee', 'liu.se', 'lmu.de', 'lnu.se', 'lsmu.lt', 'ltu.se', 'lu.lv', 'lu.se',
        'lut.fi', 'maastrichtuniversity.nl', 'mau.se', 'maynoothuniversity.ie', 'mendelu.cz',
        'metropolia.fi', 'mf.no', 'miun.se', 'mruni.eu', 'mtu.ie', 'mu-sofia.bg', 'muni.cz',
        'nebrija.es', 'ni.ac.rs', 'nmbu.no', 'nooruse.ee', 'nord.no', 'ntnu.no', 'ntua.gr',
        'oru.se', 'oslomet.no', 'ost.ch', 'osu.cz', 'ou.nl', 'oulu.fi', 'ovgu.de', 'pallasart.ee',
        'parisnanterre.fr', 'polimi.it', 'pr.ac.rs', 'pte.hu', 'rsu.lv', 'rtu.lv', 'ru.is',
        'ru.nl', 'ruc.dk', 'rug.nl', 'ruhr-uni-bochum.de', 'rwth-aachen.de', 'sciencespo.fr',
        'sdu.dk', 'setu.ie', 'sisekaitse.ee', 'sorbonne-universite.fr', 'stuba.sk', 'su.se',
        'sze.hu', 'szte.hu', 'taltech.ee', 'tcd.ie', 'th-koeln.de', 'tktk.ee', 'tlu.ee',
        'tomorrow.university', 'truni.sk', 'ttk.ee', 'ttu.ee', 'tu-berlin.de',
        'tu-braunschweig.de', 'tu-chemnitz.de', 'tu-clausthal.de', 'tu-darmstadt.de',
        'tu-dortmund.de', 'tu-dresden.de', 'tu-ilmenau.de', 'tu-sofia.bg', 'tudelft.nl',
        'tudublin.ie', 'tue.nl', 'tuke.sk', 'tul.cz', 'tum.de', 'tuni.fi', 'turiba.lv',
        'turkuamk.fi', 'tus.ie', 'u-bordeaux.fr', 'u-bourgogne.fr', 'u-paris.fr', 'u-pec.fr',
        'u-picardie.fr', 'ua.pt', 'uab.cat', 'uaic.ro', 'ual.es', 'ualg.pt', 'uam.es',
        'uamd.edu.al', 'uantwerpen.be', 'uax.es', 'ubbcluj.ro', 'ubi.pt', 'ubt-uni.net', 'uc.pt',
        'ucc.ie', 'ucd.ie', 'ucg.ac.me', 'uclm.es', 'uclouvain.be', 'ucm.es', 'uco.es',
        'ucy.ac.cy', 'udg.edu', 'udl.cat', 'uef.fi', 'uevora.pt', 'ufv.es', 'ugal.ro',
        'ugd.edu.mk', 'ugent.be', 'ugr.es', 'uhasselt.be', 'uhk.cz', 'uhu.es', 'uia.no', 'uib.no',
        'uic.es', 'uio.no', 'uis.no', 'uit.no', 'ujaen.es', 'ujep.cz', 'ukim.edu.mk',
        'uklo.edu.mk', 'ul.ie', 'ulapland.fi', 'ulb.be', 'uliege.be', 'ulisboa.pt', 'um.edu.mt',
        'um.es', 'um.si', 'uma.es', 'umb.sk', 'uminho.pt', 'umons.ac.be', 'umontpellier.fr',
        'umu.se', 'unak.is', 'unamur.be', 'unavarra.es', 'ung.si', 'uni-augsburg.de',
        'uni-bayreuth.de', 'uni-bielefeld.de', 'uni-bonn.de', 'uni-bremen.de', 'uni-corvinus.hu',
        'uni-due.de', 'uni-duisburg-essen.de', 'uni-erfurt.de', 'uni-frankfurt.de',
        'uni-freiburg.de', 'uni-goettingen.de', 'uni-greifswald.de', 'uni-halle.de',
        'uni-hamburg.de', 'uni-hannover.de', 'uni-heidelberg.de', 'uni-jena.de', 'uni-kassel.de',
        'uni-kiel.de', 'uni-koeln.de', 'uni-konstanz.de', 'uni-leipzig.de', 'uni-lj.si',
        'uni-luebeck.de', 'uni-magdeburg.de', 'uni-mainz.de', 'uni-mannheim.de', 'uni-miskolc.hu',
        'uni-muenster.de', 'uni-oldenburg.de', 'uni-osnabrueck.de', 'uni-pannon.hu',
        'uni-passau.de', 'uni-potsdam.de', 'uni-pr.edu', 'uni-regensburg.de', 'uni-rostock.de',
        'uni-siegen.de', 'uni-sofia.bg', 'uni-stuttgart.de', 'uni-tuebingen.de', 'uni-ulm.de',
        'uni-wuerzburg.de', 'uni.lu', 'uniba.it', 'uniba.sk', 'unibas.ch', 'unibas.it', 'unibe.ch',
        'unibl.org', 'unibo.it', 'unibs.it', 'unibuc.ro', 'unic.ac.cy', 'unica.it', 'unicaen.fr',
        'unical.it', 'unican.es', 'unich.it', 'unict.it', 'unideb.hu', 'unifg.it', 'unifi.it',
        'unifr.ch', 'unige.ch', 'unige.it', 'unil.ch', 'unileon.es', 'unimc.it', 'unimi.it',
        'unimib.it', 'unimol.it', 'unin.hr', 'unina.it', 'unine.ch', 'unios.hr', 'uniovi.es',
        'unipa.it', 'unipd.it', 'unipi.gr', 'unipi.it', 'unipu.hr', 'unipv.it', 'unirc.it',
        'uniri.hr', 'unirioja.es', 'uniroma1.it', 'unisg.ch', 'unishk.edu.al', 'uniss.it',
        'unist.hr', 'unistra.fr', 'unitbv.ro', 'unite.edu.mk', 'unitir.edu.al', 'unitn.it',
        'unito.it', 'univ-amu.fr', 'univ-angers.fr', 'univ-avignon.fr', 'univ-brest.fr',
        'univ-cotedazur.fr', 'univ-evry.fr', 'univ-fcomte.fr', 'univ-grenoble-alpes.fr',
        'univ-lehavre.fr', 'univ-lemans.fr', 'univ-lille.fr', 'univ-lorraine.fr', 'univ-lyon1.fr',
        'univ-lyon2.fr', 'univ-lyon3.fr', 'univ-montp3.fr', 'univ-nantes.fr', 'univ-orleans.fr',
        'univ-ovidius.ro', 'univ-paris1.fr', 'univ-paris13.fr', 'univ-paris8.fr', 'univ-perp.fr',
        'univ-poitiers.fr', 'univ-reims.fr', 'univ-rennes.fr', 'univ-rouen.fr', 'univ-savoie.fr',
        'univ-toulouse.fr', 'univ-tours.fr', 'univaasa.fi', 'unive.it',
        'universite-paris-saclay.fr', 'universityofgalway.ie', 'univpm.it', 'unizar.es',
        'unizg.hr', 'unl.pt', 'unmo.ba', 'uns.ac.rs', 'unsa.ba', 'untz.ba', 'unwe.bg', 'unze.ba',
        'uoa.gr', 'uoc.edu', 'uoc.gr', 'uoi.gr', 'up.ac.me', 'up.pt', 'upatras.gr', 'upb.ro',
        'upjs.sk', 'upm.es', 'upol.cz', 'upr.si', 'upt.al', 'upv.es', 'urv.cat', 'us.es',
        'usal.es', 'usc.gal', 'usi.ch', 'usn.no', 'ut.ee', 'utad.pt', 'utcluj.ro', 'utu.fi',
        'utwente.nl', 'uu.nl', 'uu.se', 'uv.es', 'uva.es', 'uva.fi', 'uva.nl', 'uvigo.gal',
        'uvsq.fr', 'uvt.ro', 'uzh.ch', 'vdu.lt', 'via.lv', 'vilniustech.lt', 'vsb.cz', 'vu.lt',
        'vu.nl', 'vub.be', 'vut.cz', 'wur.nl', 'zcu.cz', 'zhaw.ch', 'zhdk.ch'
             ]) as k(domain)
            where split_part(v.normalized_email, '@', 2) = k.domain
               or split_part(v.normalized_email, '@', 2) like '%.' || k.domain
         )
       )
  ),
  seed as (
    insert into public.student_free_month_claims
      (normalized_email, user_id, free_until, claimed_at)
    select distinct on (v.normalized_email)
           v.normalized_email, v.user_id, v.free_semester_ends_at,
           coalesce(v.verified_at, v.created_at)
      from public.student_verifications v
      join safe s on s.user_id = v.user_id
     where v.free_semester_ends_at is not null
       and v.free_semester_ends_at <= now() + interval '6 months'
       and (v.status = 'verified'
            or (v.status = 'expired' and v.verified_at is not null))
     order by v.normalized_email,
              coalesce(v.verified_at, v.created_at) asc, v.user_id
    on conflict (normalized_email) do nothing
    returning normalized_email
  ),
  demote as (
    update public.student_verifications v
       set status = 'expired', code_hash = null, code_expires_at = null,
           free_semester_ends_at =
             case when v.free_semester_ends_at > now()
                  then now() else v.free_semester_ends_at end
     where v.status in ('verified', 'pending')
       and v.normalized_email is not null
       and v.user_id not in (select user_id from safe)
    returning v.user_id
  ),
  neutralize as (
    update public.student_verifications v
       set free_semester_ends_at = now()
     where v.free_semester_ends_at > now()
       and (v.normalized_email is null
            or (v.status not in ('verified', 'pending')
                and v.user_id not in (select user_id from safe)))
    returning v.user_id
  )
  select (select count(*) from seed),
         (select count(*) from demote),
         (select count(*) from neutralize)
    into seeded, demoted, neutralized;
  raise notice 'student gate: seeded % free-month claim(s) from pre-existing free-period holders, demoted % legacy row(s) on domains failing the current gate, neutralized % future free-period date(s) on unsafe/un-normalizable rows',
    seeded, demoted, neutralized;
end $$;

-- Legacy verified rows: fill the dates they were promised, never infinity.
update public.student_verifications
   set expires_at = least(coalesce(verified_at, created_at), now())
         + interval '12 months'
 where status = 'verified' and expires_at is null;

update public.student_verifications
   set free_semester_ends_at =
         least(coalesce(verified_at, created_at), now())
         + interval '6 months'
 where status = 'verified' and free_semester_ends_at is null;

-- Second seeding pass: verified rows whose free date was null until the
-- backfill above (the first pass, inside the demotion block, already
-- claimed every inbox with grant evidence; on conflict the earliest
-- grant seeded there stands).
insert into public.student_free_month_claims (normalized_email, user_id, free_until, claimed_at)
select distinct on (normalized_email)
       normalized_email, user_id, free_semester_ends_at,
       coalesce(verified_at, created_at)
  from public.student_verifications
 where status = 'verified' and normalized_email is not null
   and free_semester_ends_at is not null
   and free_semester_ends_at <= now() + interval '6 months'
 order by normalized_email, coalesce(verified_at, created_at) asc, user_id
on conflict (normalized_email) do nothing;

-- Demote duplicate verified inboxes and un-normalizable verified rows
-- before the unique index, so the index creation cannot fail on legacy data.
with ranked as (
  select user_id,
         row_number() over (
           partition by normalized_email
           order by coalesce(verified_at, created_at) asc, user_id
         ) as rn
    from public.student_verifications
   where status = 'verified' and normalized_email is not null
)
update public.student_verifications v
   set status = 'expired', code_hash = null, code_expires_at = null,
       free_semester_ends_at =
         case when v.free_semester_ends_at > now()
              then now() else v.free_semester_ends_at end
  from ranked r
 where v.user_id = r.user_id and r.rn > 1;

update public.student_verifications
   set status = 'expired', code_hash = null, code_expires_at = null,
       free_semester_ends_at =
         case when free_semester_ends_at > now()
              then now() else free_semester_ends_at end
 where status = 'verified' and normalized_email is null;

create unique index if not exists student_verifications_verified_email_uniq
  on public.student_verifications (normalized_email)
  where status = 'verified' and normalized_email is not null;

-- Send ledger for per-account / per-target caps.
create table if not exists public.student_code_sends (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  normalized_email text not null,
  sent_at timestamptz not null default now()
);
create index if not exists student_code_sends_user_sent_idx
  on public.student_code_sends (user_id, sent_at desc);
create index if not exists student_code_sends_target_sent_idx
  on public.student_code_sends (normalized_email, sent_at desc);
-- The 30-day prune in student_start_code deletes by sent_at alone.
create index if not exists student_code_sends_sent_idx
  on public.student_code_sends (sent_at);
alter table public.student_code_sends enable row level security;
revoke all on public.student_code_sends from anon, authenticated, public;
grant select, insert, update, delete
  on public.student_code_sends to service_role;

-- Tombstone hygiene: when a verification row is deleted (account deletion
-- cascades), detach the claim from the dead user id but keep the claim.
create or replace function public.student_claim_detach_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.student_free_month_claims
     set user_id = null
   where user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.student_claim_detach_on_delete()
  from public, anon, authenticated;

drop trigger if exists student_verifications_claim_detach
  on public.student_verifications;
create trigger student_verifications_claim_detach
  after delete on public.student_verifications
  for each row execute function public.student_claim_detach_on_delete();

-- Atomic code start. Caps mirror lib/student-verification.ts constants:
-- 5 sends/account/hour, 10/account/day, 3/target/hour, 5/target/day,
-- 60s cooldown, 15 attempts/rolling 24h (resend never resets attempts).
create or replace function public.student_start_code(
  p_user_id uuid,
  p_email text,
  p_normalized_email text,
  p_domain text,
  p_code_hash text,
  p_now timestamptz,
  p_code_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_v public.student_verifications%rowtype;
  account_hour integer;
  account_day integer;
  target_hour integer;
  target_day integer;
  claim_exists boolean;
  own_free_used boolean;
  row_found boolean;
begin
  perform pg_advisory_xact_lock(hashtext('student-user:' || p_user_id::text));
  perform pg_advisory_xact_lock(hashtext('student-email:' || p_normalized_email));

  select * into row_v
    from public.student_verifications
   where user_id = p_user_id
   for update;
  row_found := found;

  -- Already verified and unexpired ON THIS INBOX: null expiry fails
  -- closed (not verified). Verified on a different inbox falls through
  -- so the user can re-verify a new university email (free-month end
  -- and claim rules are preserved below).
  if row_found and row_v.status = 'verified'
     and row_v.normalized_email = p_normalized_email
     and row_v.expires_at is not null and row_v.expires_at > p_now then
    return jsonb_build_object(
      'outcome', 'already_verified',
      'free_until', row_v.free_semester_ends_at,
      'expires_at', row_v.expires_at,
      'free_month_used',
        row_v.free_semester_ends_at is null
        or row_v.free_semester_ends_at <= p_now,
      'free_month_state',
        case when row_v.free_semester_ends_at is not null
                  and row_v.free_semester_ends_at > p_now
             then 'active' else 'used' end
    );
  end if;

  -- H8: an expired verified row no longer locks the inbox forever.
  -- Demote expired holders of this inbox (frees the unique index);
  -- only an ACTIVE verified row blocks takeover. The free-month claim
  -- tombstone is untouched, so takeover mints no second free month.
  update public.student_verifications
     set status = 'expired', code_hash = null, code_expires_at = null
   where status = 'verified'
     and normalized_email = p_normalized_email
     and user_id <> p_user_id
     and (expires_at is null or expires_at <= p_now);

  if exists (
    select 1 from public.student_verifications
     where status = 'verified'
       and normalized_email = p_normalized_email
       and user_id <> p_user_id
       and expires_at is not null and expires_at > p_now
  ) then
    return jsonb_build_object('outcome', 'email_taken');
  end if;

  if row_found and row_v.code_sent_at is not null
     and row_v.code_sent_at > p_now - interval '60 seconds' then
    return jsonb_build_object('outcome', 'cooldown');
  end if;

  -- Locked out by the attempt budget: sending another code would be spam
  -- the user cannot use. Window is rolling 24h from the first attempt.
  if row_found and row_v.attempts_in_window >= 15
     and row_v.attempt_window_started_at is not null
     and row_v.attempt_window_started_at > p_now - interval '24 hours' then
    return jsonb_build_object('outcome', 'locked');
  end if;

  delete from public.student_code_sends
   where sent_at < p_now - interval '30 days';

  select count(*) filter (where sent_at > p_now - interval '1 hour'),
         count(*)
    into account_hour, account_day
    from public.student_code_sends
   where user_id = p_user_id and sent_at > p_now - interval '24 hours';
  select count(*) filter (where sent_at > p_now - interval '1 hour'),
         count(*)
    into target_hour, target_day
    from public.student_code_sends
   where normalized_email = p_normalized_email
     and sent_at > p_now - interval '24 hours';

  if account_hour >= 5 or account_day >= 10 then
    return jsonb_build_object('outcome', 'account_cap');
  end if;
  if target_hour >= 3 or target_day >= 5 then
    return jsonb_build_object('outcome', 'target_cap');
  end if;

  claim_exists := exists (
    select 1 from public.student_free_month_claims
     where normalized_email = p_normalized_email
  );
  own_free_used := row_found and row_v.free_semester_ends_at is not null;

  insert into public.student_verifications (
    user_id, university_email, normalized_email, institution_domain,
    status, verified_at, expires_at, free_semester_ends_at,
    code_hash, code_expires_at, code_attempts, code_sent_at,
    attempt_window_started_at, attempts_in_window
  ) values (
    p_user_id, p_email, p_normalized_email, p_domain,
    'pending', null, null,
    case when row_found then row_v.free_semester_ends_at else null end,
    p_code_hash, p_code_expires_at,
    -- A new code resets the per-code count (5/code) but NEVER the rolling
    -- 24h attempt budget below (15/day/account): resending cannot buy
    -- more guesses, it only replaces the code being guessed.
    0,
    p_now,
    case when row_found
              and row_v.attempt_window_started_at is not null
              and row_v.attempt_window_started_at > p_now - interval '24 hours'
         then row_v.attempt_window_started_at else null end,
    case when row_found
              and row_v.attempt_window_started_at is not null
              and row_v.attempt_window_started_at > p_now - interval '24 hours'
         then row_v.attempts_in_window else 0 end
  )
  on conflict (user_id) do update set
    university_email = excluded.university_email,
    normalized_email = excluded.normalized_email,
    institution_domain = excluded.institution_domain,
    status = 'pending',
    verified_at = null,
    expires_at = null,
    free_semester_ends_at = excluded.free_semester_ends_at,
    code_hash = excluded.code_hash,
    code_expires_at = excluded.code_expires_at,
    code_attempts = excluded.code_attempts,
    code_sent_at = excluded.code_sent_at,
    attempt_window_started_at = excluded.attempt_window_started_at,
    attempts_in_window = excluded.attempts_in_window;

  insert into public.student_code_sends (user_id, normalized_email, sent_at)
  values (p_user_id, p_normalized_email, p_now);

  return jsonb_build_object(
    'outcome', 'sent',
    -- For the email copy (sent to the inbox itself, so no probing leak):
    'free_month_used_any', claim_exists or own_free_used,
    -- For the API response to the requester (own row only):
    'free_month_used', own_free_used,
    'free_until', case when row_found then row_v.free_semester_ends_at else null end
  );
end;
$$;
revoke all on function public.student_start_code(uuid, text, text, text, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.student_start_code(uuid, text, text, text, text, timestamptz, timestamptz)
  to service_role;

-- Atomic code confirm. The code hash binds user+email+code (HMAC in app);
-- this function additionally binds the stored row state: pending status,
-- exact email, exact hash, unexpired code — all checked and mutated in
-- one transaction under row + advisory locks, so concurrent starts or
-- confirms cannot verify an unproven email or double-grant a free month.
create or replace function public.student_confirm_code(
  p_user_id uuid,
  p_email text,
  p_normalized_email text,
  p_code_hash text,
  p_now timestamptz,
  p_expires_at timestamptz,
  p_free_until_candidate timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_v public.student_verifications%rowtype;
  claim public.student_free_month_claims%rowtype;
  free_until timestamptz;
  free_used boolean;
  free_state text;
  claim_found boolean;
  inserted integer;
begin
  perform pg_advisory_xact_lock(hashtext('student-user:' || p_user_id::text));

  select * into row_v
    from public.student_verifications
   where user_id = p_user_id
   for update;

  if not found or row_v.status <> 'pending' or row_v.code_hash is null then
    return jsonb_build_object('outcome', 'no_code');
  end if;

  -- A newer start replaced the pending email after the caller read the
  -- row: the submitted code was for the old inbox. Never verify the new
  -- unproven one, and do not burn an attempt for the race.
  if row_v.university_email <> p_email
     or row_v.normalized_email is distinct from p_normalized_email then
    return jsonb_build_object('outcome', 'stale');
  end if;

  perform pg_advisory_xact_lock(hashtext('student-email:' || p_normalized_email));

  if row_v.code_expires_at is null or row_v.code_expires_at <= p_now then
    return jsonb_build_object('outcome', 'expired');
  end if;

  -- Roll the attempt window if it has aged out.
  if row_v.attempt_window_started_at is null
     or row_v.attempt_window_started_at <= p_now - interval '24 hours' then
    row_v.attempts_in_window := 0;
    row_v.attempt_window_started_at := null;
  end if;

  if row_v.code_attempts >= 5 or row_v.attempts_in_window >= 15 then
    return jsonb_build_object('outcome', 'locked');
  end if;

  if row_v.code_hash <> p_code_hash then
    update public.student_verifications
       set code_attempts = code_attempts + 1,
           attempts_in_window = row_v.attempts_in_window + 1,
           attempt_window_started_at =
             coalesce(row_v.attempt_window_started_at, p_now)
     where user_id = p_user_id
       and status = 'pending'
       and code_hash = row_v.code_hash;
    return jsonb_build_object(
      'outcome', 'wrong',
      'attempts_remaining',
        greatest(0, least(5 - (row_v.code_attempts + 1),
                          15 - (row_v.attempts_in_window + 1)))
    );
  end if;

  -- Correct code. One ACTIVE verified inbox -> one account (H8:
  -- demote expired holders first so the unique index admits takeover;
  -- the advisory email lock above serializes this against starts).
  update public.student_verifications
     set status = 'expired', code_hash = null, code_expires_at = null
   where status = 'verified'
     and normalized_email = p_normalized_email
     and user_id <> p_user_id
     and (expires_at is null or expires_at <= p_now);

  if exists (
    select 1 from public.student_verifications
     where status = 'verified'
       and normalized_email = p_normalized_email
       and user_id <> p_user_id
       and expires_at is not null and expires_at > p_now
  ) then
    return jsonb_build_object('outcome', 'email_taken');
  end if;

  select * into claim
    from public.student_free_month_claims
   where normalized_email = p_normalized_email;
  claim_found := found;

  if claim_found and claim.user_id is not distinct from p_user_id then
    -- This account's own claim is authoritative for this inbox; a
    -- divergent date carried on the row does not extend it.
    free_until := claim.free_until;
    free_used := free_until <= p_now;
    free_state := case when free_used then 'used' else 'active' end;
  elsif claim_found then
    -- Claim/tombstone from another (or deleted) account with this
    -- inbox: the existing claim wins over any free-period date this
    -- account carries in (e.g. obtained via a since-demoted fake
    -- domain or a duplicate account), so re-verification cannot
    -- resurrect or extend a free period here. Verification succeeds,
    -- no free period is granted: the date written is neutralized to
    -- the past, never the claim's possibly-future end (which would
    -- grant the remainder) and never null (which later code reads as
    -- "no grant yet").
    free_until := least(claim.free_until, p_now);
    free_used := true;
    free_state := 'used';
  elsif row_v.free_semester_ends_at is not null then
    -- This account was already granted its free period (on this or a
    -- previous inbox) and this inbox has no claim yet; keep its end
    -- date and record the claim for this inbox.
    free_until := row_v.free_semester_ends_at;
    free_used := free_until <= p_now;
    free_state := case when free_used then 'used' else 'active' end;
    insert into public.student_free_month_claims
      (normalized_email, user_id, free_until)
    values (p_normalized_email, p_user_id, free_until)
    on conflict (normalized_email) do nothing;
    get diagnostics inserted = row_count;
    if inserted = 0 then
      -- A claim for this inbox appeared despite the advisory lock:
      -- it wins over the carried date, same as the branch above.
      select * into claim
        from public.student_free_month_claims
       where normalized_email = p_normalized_email;
      if found and claim.user_id is distinct from p_user_id then
        free_until := least(claim.free_until, p_now);
        free_used := true;
        free_state := 'used';
      end if;
    end if;
  else
    begin
      insert into public.student_free_month_claims
        (normalized_email, user_id, free_until)
      values (p_normalized_email, p_user_id, p_free_until_candidate);
      free_until := p_free_until_candidate;
      free_used := false;
      free_state := 'newly_granted';
    exception when unique_violation then
      return jsonb_build_object('outcome', 'email_taken');
    end;
  end if;

  update public.student_verifications
     set status = 'verified',
         verified_at = p_now,
         expires_at = p_expires_at,
         free_semester_ends_at = free_until,
         normalized_email = p_normalized_email,
         code_hash = null,
         code_expires_at = null,
         code_attempts = 0,
         attempts_in_window = 0,
         attempt_window_started_at = null
   where user_id = p_user_id
     and status = 'pending'
     and university_email = p_email
     and code_hash = p_code_hash;

  if not found then
    return jsonb_build_object('outcome', 'stale');
  end if;

  return jsonb_build_object(
    'outcome', 'verified',
    'free_until', free_until,
    'expires_at', p_expires_at,
    'free_month_used', free_used,
    'free_month_state', free_state
  );
end;
$$;
revoke all on function public.student_confirm_code(uuid, text, text, text, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.student_confirm_code(uuid, text, text, text, timestamptz, timestamptz, timestamptz)
  to service_role;

-- Authenticated users still read only their own safe columns (grant from
-- 202612300001); normalized_email / attempt counters are NOT granted.
grant select, insert, update, delete
  on public.student_verifications to service_role;
