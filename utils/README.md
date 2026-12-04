The elements present in this folder do not and should not contribute to the widget, I have put them here just to index them with git.

Copy the complete `commissioning-update.ts` into the Foundry functions repository as `src/commissioning-update.ts`. It includes imports, the exported `CommissioningFunctions` class, and all helpers. Expose it from `src/index.ts`:

```typescript
export { CommissioningFunctions } from "./commissioning-update";
```

Publish `updateCommissioning` for a new Action without changing the legacy method. The ontology imports and search methods must match the production generated names. All limited queries use ordering, as required by TSv1.

Only `project` and `changedFields` are required. `currentUser` is optional, matching legacy; when supplied it is copied into the new history records.

Run isolated logic tests from the widget repository with `node --test utils/commissioning-update.test.mjs`. These substitute Foundry dependencies; actual generated types and Action settings must be checked in Foundry.
