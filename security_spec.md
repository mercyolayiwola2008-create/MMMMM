# M.Pharm Store — Security Specification (Phase 0 TDD)

## Data Invariants
1. **Strict Cost Isolation**: No staff account may ever read, list, create, update, or delete `/productCosts`, `/batchCosts`, `/saleCosts`, `/stockMovementCosts`, `/expenses`, `/costHistory`, `/competitorPrices`, `/priceApprovals`, `/dailySummaries`, `/settings`, or `/importJobs`.
2. **Owner Bootstrapping & Verified Email**: Owner status is granted only when `request.auth.token.email_verified == true` and either the email matches the runtime owner email or a trusted `/roles/{uid}` document owned by an existing owner assigns `role: 'owner'`.
3. **Zero Self-Promotion**: Staff users cannot modify their own `role` field, cannot create `/roles/{uid}` without an active `/staffAllowlist/{emailKey}` entry, and cannot assign `role: 'owner'`.
4. **Staff Stock Boundaries**: Staff can read `/products`, `/batches`, `/sections`, `/suppliers`, `/sales`, `/stockMovements`, and `/dailySalesSummaries`, create sales/movements with their own `uid`, and decrement/increment batch & product quantities without modifying `sellPrice`, `minStock`, `name`, or `section`.
5. **No Cost Shadow Fields on Staff Collections**: `/products`, `/batches`, `/sales`, `/stockMovements`, and `/dailySalesSummaries` use strict `hasOnly()` allowlists so cost or margin fields cannot be injected.
6. **ID Poisoning & Size Bounds**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string and array field has explicit size checks.
7. **Immutable Identity Fields**: `uid`, `cashierUid`, `recordedByUid`, `createdByUid`, `createdAt`, and `isImported` cannot be rewritten by unauthorized updates.

## Dirty Dozen Adversarial Payloads
1. Staff reads `/productCosts/prod_1` -> `PERMISSION_DENIED`
2. Staff lists `/expenses` -> `PERMISSION_DENIED`
3. Staff reads `/dailySummaries/2026-12-31` -> `PERMISSION_DENIED`
4. Staff updates `/roles/{staffUid}` with `{ "role": "owner" }` -> `PERMISSION_DENIED`
5. Unverified email matching owner tries reading `/settings/store` -> `PERMISSION_DENIED`
6. Staff updates `/products/prod_1` adding shadow field `{ "costPrice": 500 }` -> `PERMISSION_DENIED`
7. Staff updates `/products/prod_1` modifying `{ "sellPrice": 10 }` -> `PERMISSION_DENIED`
8. Staff creates `/sales/sale_1` spoofing `{ "cashierUid": "someone_else" }` -> `PERMISSION_DENIED`
9. Staff creates `/products/bad$id` with invalid document ID characters -> `PERMISSION_DENIED`
10. Owner creates `/expenses/exp_1` with negative amount `{ "amount": -500 }` -> `PERMISSION_DENIED`
11. Uninvited signed-in user tries creating `/roles/{uid}` with `{ "role": "staff" }` -> `PERMISSION_DENIED`
12. Staff deletes `/sales/sale_1` -> `PERMISSION_DENIED`
