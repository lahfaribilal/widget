The elements present in this folder do not and should not contribute to the widget, I have put them here just to index them with git.

Paste the entire content of `commissioning-update.ts` **inside the existing exported TypeScript v1 production class**. It is a method snippet, not a standalone module; its helpers and constants are local to the method. Publish `updateCommissioning` for a new Action without changing the legacy method.

Reuse the production imports for `Edits`, `Filters`, `LocalDate`, `OntologyEditFunction`, `Timestamp`, `UserFacingError`, `Uuid`, `Objects`, and the object types in the method. Their generated names must match the production environment.

Run isolated logic tests from the widget repository with `node --test utils/commissioning-update.test.mjs`. These substitute Foundry dependencies; actual generated types and Action settings must be checked in Foundry.
