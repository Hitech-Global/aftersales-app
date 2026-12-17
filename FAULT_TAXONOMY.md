# Candidate fault taxonomy (not production enabled)

Separate three facts: return/handling reason (existing), reported symptom (new optional candidate), and inspection result (existing or separately designed). A reported symptom is not a verified defect and must never select a handling route or alter stock, RMA, approval, finance, or WAC.

- PSI is the authoritative SKU/category source. Only an exact, authorized SKU match may supply a category. Never ask staff to select a product category, infer it from SKU prefixes, or use a brand/return warehouse as a substitute.
- Unavailable, ambiguous, unmatched, or unmapped categories must not block existing entry. Offer only general symptom choices, other, and unknown; keep existing description intact.
- Candidate English aliases in fault-taxonomy.js are not verified PSI category identifiers. Before enabling, confirm actual category IDs and localized display names from an authenticated PSI contract. Unknown values fail closed to general options.
- Specific symptom options cover mouse, keyboard, headset, speaker, gamepad, storage, mousepad and camera. Category groups and labels must be validated against real historical case descriptions. Existing exploratory Overview keyword themes remain distinct from structured user-reported symptoms.
- No migration, persistence, frontend wiring, historical backfill, or change to current production behavior is included in this branch.
- Future acceptance: optional symptom selection; Chinese, English, Indonesian labels; preserve explicit Other/Unknown; no automatic diagnosis; filter/drilldown counts use the exact existing scope and distinguish missing symptoms from confirmed faults. Test no permission leaks, no stale result after SKU/country/brand changes, and no workflow regression.
- Run: node --test scripts/fault-taxonomy.test.cjs

