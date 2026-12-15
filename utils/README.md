The elements present in this folder do not and should not contribute to the widget, I have put them here just to index them with git.

Copy the complete `commissioning-update.ts` into the Foundry functions repository as `src/commissioning-update.ts`. It includes imports, the exported `CommissioningFunctions` class, and all helpers. Expose it from `src/index.ts`:

```typescript
export { CommissioningFunctions } from "./commissioning-update";
```

Publish `updateCommissioning` for a new Action without changing the legacy method. The ontology imports and search methods must match the production generated names. All limited queries use ordering, as required by TSv1.

Only `project` and `changedFields` are required. `currentUser` is optional, matching legacy; when supplied it is copied into the new history records.

Run isolated logic tests from the widget repository with `node --test utils/commissioning-update.test.mjs`. These substitute Foundry dependencies; actual generated types and Action settings must be checked in Foundry.

## Add projected status

Copy `vehicle-management-functions.ts` into the Foundry functions repository and expose the class from `src/index.ts`:

```typescript
export { VehicleManagementFunctions } from "./vehicle-management-functions";
```

Bind a new **Add projected status** Action to `addProjectedStatus`. Require `project`, `status`, `startDate`, and `endDate`. Keep `operational` and `currentUser` optional. Status validation matches the existing `newStatus` catalogue after normalizing case, whitespace, slash spacing, and the `Shipment` alias, and the function enforces the percentage for Functional Partial. Use the existing Vehicle Management permissions and Action snapshot isolation. The write to the association's modification timestamp gives simultaneous adds for one association a common conflict target.

The expected Foundry preview shows the new projection and its linked Gantt entry, plus the association timestamp update. Check a one-day projection, one with a shared boundary that must fail, and one that overlays a recorded status. The source events and current status are preserved. Verify the new entry in any backend consolidation/reporting consumer before release. The existing current-status Action can close an active projection, so also verify that sequence before enabling both flows together.

Run the isolated checks with `node --test utils/add-projected-status.test.mjs`.

## Edit and remove projected status

The same class exposes `editProjectedStatus(project, projection, status, startDate, endDate, operational?, currentUser?)` and `deleteProjectedStatus(project, projection)`. Pass the association and the selected projection as object references. Publish each method behind its own Action with the existing Vehicle Management permissions and snapshot isolation.

Edit validates the inclusive range against other projections and updates the selected projection and its linked Gantt entry. Remove deletes that pair. Both update the association's modification timestamp and preserve its current status and source history. An older projection may cover a gap where the legacy Action previously deleted recorded intervals. Check that case in Foundry.


Status compatibility applies to both Add and Edit. `In transit / Shipment` matches the legacy catalogue value `Shipment`; case variants such as `Blocking Point` and `Blocking point` also match. The supplied trimmed label is written consistently to the projection and linked Gantt entry. Unknown statuses remain rejected. Publish the updated class and point both Actions to the new function version.
