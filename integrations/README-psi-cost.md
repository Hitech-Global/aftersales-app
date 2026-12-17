# Aftersales PSI cost evidence / 售后成本证据接入

Status: isolated development branch; not mounted or deployed.

The backend calls the PSI MCP `get_confirmed_wac_history` tool through a server-configured HTTPS endpoint and dedicated credential. The reader verifies exact country, brand, SKU and warehouse, preserves decimal strings and source IDs, and marks missing/incomplete evidence. It never chooses a cost automatically, computes a financial loss, converts currency, writes a resolution, changes stock, or posts a payment.

## Business boundaries

- Existing return approvals, warranty replacement/top-up, finance approval and receipts, damaged-box stock-in and factory repair remain unchanged.
- For a future financial cost posting: resolve authoritative applicable WAC in PSI (including effective date, canonical SKU and location); recheck authorization and source; record a stable cost snapshot alongside the confirmed resolution under existing transaction and permission controls. No posting if cost, currency or source is unresolved. The historical record must not change with subsequent WAC updates.
- Missing PSI access must not block unrelated case handling. Expose a clear missing/unavailable/review state and allow an explicit retry; do not substitute zero, SRP, FOB or user-entered fallback.
- Never treat warranty top-up as another original product sale or infer a BigSeller stock movement from the cost lookup.
- Before production: add reviewed locked dependencies, real PSI staging deployment with PostgreSQL, source matching/parity tests, staff cost permission binding, cost snapshot posting policy approval, regression and trilingual UI/performance acceptance. Do not enable the integration until these gates pass.

Test command: `node --test test/psi-cost-reader.test.cjs`. Set PSI_TEST_ROOT to the isolated PSI feature checkout for the optional real cross-repository HTTP test. Requires the official v1 MCP SDK (tested at 1.32.2), Express and Zod in the test environment. Five tests passed with PSI_TEST_ROOT in the Hitech test environment; fixture costs only.

## Dated WAC consumer

`readApplicable({sku_code,brand,country,warehouse,as_of_date})` now calls PSI `get_applicable_wac` and validates request identity, exact location, response basis, cost source ID, decimal-string amount, currency and inclusive/exclusive period boundaries. Matched results are immutable cost evidence only; missing/review states contain no cost. Malformed responses and unavailable/rejected calls fail closed. No automatic fallback to zero, SRP or FOB. No database writes or approval changes.

Current RMA records store country codes (ID/MY/TH/SG) and aftersales_date; PSI uses exact warehouse/country names. The existing damaged-box warehouse is a stock-in destination, not proof of the source warehouse of the sold unit. Do not infer the source warehouse or the accounting reference date from the RMA country, destination or creation time. Before connecting this reader to posting, the business workflow must resolve the exact PSI SKU/location and explicitly establish the cost reference date; retain existing financial approval rules.

Seven tests passed, including the real official MCP client against the isolated PSI development server using fixtures, dated lookup, missing cost and cross-location rejection. Production deployment/credentials, actual session permissions, live data reconciliation and cost posting are still pending. No production data was changed.
