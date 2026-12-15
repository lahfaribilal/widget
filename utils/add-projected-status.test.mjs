import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = stripTypeScriptTypes(readFileSync(new URL("./vehicle-management-functions.ts", import.meta.url), "utf8")
  .replace(/^import[\s\S]*?from "@foundry\/[^"\n]+";\r?\n/gm, "")
  .replace(/@Edits\([^\n]+\)\r?\n/g, "")
  .replace(/@OntologyEditFunction\(\)\r?\n/g, "")
  .replace("export class VehicleManagementFunctions", "class VehicleManagementFunctions"));

const date = value => ({
  toJsDate: () => new Date(value + "T00:00:00.000Z"),
  plusDays: days => date(new Date(Date.parse(value) + days * 86_400_000).toISOString().slice(0, 10)),
});
const properties = new Proxy({}, {
  get: (_, key) => ({ exactMatch: value => row => row[key] === value, asc: () => key }),
});
const query = rows => ({
  filter: build => query(rows.filter(build(properties))),
  orderBy: () => ({ takeAsync: async take => rows.slice(0, take) }),
  allAsync: async () => rows,
});

function fixture() {
  const projections = [], created = [], links = [];
  const recorded = Object.freeze({
    primaryKey_: "original", projectPk: "selected", hitorizationSource: "TimeLine_View", status: "Customer Usage",
  });
  const histories = [recorded];
  const association = {
    pk: "selected", pkLink: "vehicle", projectConecned: "J4U", vin: "VIN",
    status: "Customer Usage", _Operationnal: undefined,
    vmVehiclesProjectHistorizations: { add: record => links.push(record) },
  };
  const create = type => primaryKey_ => {
    const record = { type, primaryKey_ };
    created.push(record);
    return record;
  };
  const now = new Date("2026-12-14T12:34:56Z");
  const context = {
    Filters: {
      and: (...predicates) => row => predicates.every(predicate => predicate(row)),
      or: (...predicates) => row => predicates.some(predicate => predicate(row)),
    },
    Objects: {
      search: () => ({
        hiddenVehicleManagementDropdownMapping: () => query(["Blocking point", "Functional Partial", "Shipment"].map(newStatus => ({ newStatus }))),
        vmVehicleProjectionByProject: () => query(projections),
        vmVehiclesProjectHistorization: () => query(histories),
      }),
      create: () => ({
        vmVehicleProjectionByProject: create("projection"),
        vmVehiclesProjectHistorization: create("history"),
      }),
    },
    Timestamp: { now: () => now, fromJsDate: value => value },
    UserFacingError: Error,
    Uuid: { random: () => "new-projection" },
  };
  const functions = runInNewContext(source + "\nnew VehicleManagementFunctions()", context);
  const add = (start, end, status = "Blocking point", percentage, user) =>
    functions.addProjectedStatus(association, status, date(start), date(end), percentage, user);
  const edit = (projection, start, end, status = "Blocking point", percentage, user) =>
    functions.editProjectedStatus(association, projection, status, date(start), date(end), percentage, user);
  const remove = projection => functions.deleteProjectedStatus(association, projection);
  function seedProjection(id, start, end) {
    const history = {
      primaryKey_: id + "-gantt", projectPk: association.pk, vehiclePk: association.pkLink,
      projectConcerned: association.projectConecned, hitorizationSource: "Timeline_view Projection",
      status: "Functional Partial", operational: "25%", startDateProjection: date(start), endDateProjection: date(end),
      creator: "original-author", user: "original-author",
      delete() { histories.splice(histories.indexOf(this), 1); },
    };
    const projection = {
      primaryKey_: id, projectPk: association.pk, historyRecordId: history.primaryKey_,
      actionStatus: history.status, opertional: history.operational, startDate: date(start), endDate: date(end),
      creator: "original-author", delete() { projections.splice(projections.indexOf(this), 1); },
    };
    projections.push(projection);
    histories.push(history);
    return { projection, history };
  }
  return { add, edit, remove, seedProjection, association, recorded, histories, projections, created, links, now };
}

test("creates the projection and its linked full-day Gantt entry without rewriting current status or history", async () => {
  const f = fixture();
  await f.add("2026-12-14", "2026-12-14", "Functional Partial", "75%", "actor");
  const [projection, history] = f.created;
  assert.equal(f.created.length, 2);
  assert.equal(projection.type, "projection");
  assert.equal(history.type, "history");
  assert.equal(projection.historyRecordId, history.primaryKey_);
  assert.equal(projection.primaryKey_, history.primaryKey_);
  assert.equal(projection.actionType, "Real");
  assert.equal(projection.projectPk, f.association.pk);
  assert.equal(history.projectPk, f.association.pk);
  assert.equal(history.vehiclePk, f.association.pkLink);
  assert.equal(history.vin, f.association.vin);
  assert.equal(history.hitorizationSource, "Timeline_view Projection");
  assert.equal(history.statusStartTime.toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(history.statusEndTime.toISOString(), "2026-12-15T00:00:00.000Z");
  assert.equal(history.endDateProjection.toJsDate().toISOString().slice(0, 10), "2026-12-14");
  assert.equal(history.operational, "75%");
  assert.equal(projection.opertional, "75%");
  assert.equal(history.user, "actor");
  assert.equal(f.links[0], history);
  assert.equal(f.association.status, "Customer Usage");
  assert.equal(f.association._Operationnal, undefined);
  assert.equal(f.association.modificationTimestamp, f.now);
  assert.equal(f.histories[0], f.recorded);
});

test("rejects either shared boundary, containment, and covering before creating any edits", async () => {
  const f = fixture();
  f.projections.push({ projectPk: "selected", startDate: date("2026-12-05"), endDate: date("2026-12-10") });
  for (const [start, end] of [["04", "05"], ["10", "11"], ["07", "07"], ["01", "12"]]) {
    await assert.rejects(f.add("2026-12-" + start, "2026-12-" + end), /already exists/);
  }
  assert.equal(f.created.length, 0);
  assert.equal(f.association.modificationTimestamp, undefined);
  await f.add("2026-12-11", "2026-12-12");
  assert.equal(f.created.length, 2);
});

test("honors a legacy projection history row for the same vehicle and project only", async () => {
  const f = fixture();
  f.histories.push({
    primaryKey_: "legacy", vehiclePk: "vehicle", projectConcerned: "J4U",
    hitorizationSource: "Timeline_view Projection",
    statusStartTime: { toJsDate: () => new Date("2026-11-02T13:00:00Z") },
    statusEndTime: { toJsDate: () => new Date("2026-11-05T13:00:00Z") },
  });
  await assert.rejects(f.add("2026-11-05", "2026-11-06"), /already exists/);
  f.histories[1].projectPk = "another-association";
  await f.add("2026-11-05", "2026-11-06", "Blocking point", "25%");
  assert.equal(f.created[0].opertional, undefined);
});

test("rejects reversed dates, invalid operational percentages, and unknown statuses", async () => {
  const f = fixture();
  await assert.rejects(f.add("2027-01-05", "2027-01-04"), /on or after/);
  await assert.rejects(f.add("2027-01-04", "2027-01-04", "Functional Partial", "100%"), /Operational/);
  await assert.rejects(f.add("2027-01-04", "2027-01-04", "Unknown"), /not allowed/);
  assert.equal(f.created.length, 0);
  await f.add("2027-01-04", "2027-01-04");
  assert.equal(f.created.length, 2);
});

test("edit excludes itself from overlap, rejects a neighbor's shared day, and updates both records in place", async () => {
  const f = fixture();
  const { projection, history } = f.seedProjection("target", "2026-12-07", "2026-12-08");
  const other = f.seedProjection("other", "2026-12-10", "2026-12-11");
  await assert.rejects(f.edit(projection, "2026-12-08", "2026-12-10"), /already exists/);
  assert.equal(projection.actionStatus, "Functional Partial");
  assert.equal(history.modificationTimestamp, undefined);
  assert.equal(f.association.modificationTimestamp, undefined);

  await f.edit(projection, "2026-12-08", "2026-12-09", "Blocking point", undefined, "editor");
  assert.equal(projection.actionStatus, "Blocking point");
  assert.equal(history.status, "Blocking point");
  assert.equal(history.statusStartTime.toISOString(), "2026-12-08T00:00:00.000Z");
  assert.equal(history.statusEndTime.toISOString(), "2026-12-10T00:00:00.000Z");
  assert.equal(projection.opertional, undefined);
  assert.equal(history.operational, undefined);
  assert.equal(history.user, "editor");
  assert.equal(history.creator, "original-author");
  assert.equal(projection.historyRecordId, history.primaryKey_);
  assert.equal(other.history.status, "Functional Partial");
  assert.equal(f.association.status, "Customer Usage");
  assert.equal(f.histories[0], f.recorded);
  assert.equal(f.created.length, 0);
});

test("delete removes the selected projection and its legacy linked Gantt entry only", async () => {
  const f = fixture();
  const { projection, history } = f.seedProjection("target", "2026-12-07", "2026-12-08");
  const other = f.seedProjection("other", "2026-12-10", "2026-12-11");
  history.projectPk = undefined;
  await f.remove(projection);
  assert.deepEqual(f.projections, [other.projection]);
  assert.deepEqual(f.histories, [f.recorded, other.history]);
  assert.equal(f.association.status, "Customer Usage");
  assert.equal(f.association.modificationTimestamp, f.now);
});

test("edit and delete reject links to original history or a shared projection entry without writing", async () => {
  const f = fixture();
  const { projection, history } = f.seedProjection("target", "2026-12-07", "2026-12-08");
  projection.historyRecordId = f.recorded.primaryKey_;
  await assert.rejects(f.edit(projection, "2026-12-07", "2026-12-08"), /unique linked Gantt entry/);
  await assert.rejects(f.remove(projection), /unique linked Gantt entry/);
  projection.historyRecordId = history.primaryKey_;
  f.projections.push({ primaryKey_: "other-projection", projectPk: "another-association", historyRecordId: history.primaryKey_ });
  await assert.rejects(f.edit(projection, "2026-12-07", "2026-12-08"), /unique linked Gantt entry/);
  await assert.rejects(f.remove(projection), /unique linked Gantt entry/);
  assert.deepEqual(f.histories, [f.recorded, history]);
  assert.equal(f.association.modificationTimestamp, undefined);
});


test("add and edit accept canonical dropdown labels backed by legacy catalogue variants", async () => {
  const f = fixture();
  await f.add("2027-02-15", "2027-02-16", "In transit / Shipment");
  assert.equal(f.created[0].actionStatus, "In transit / Shipment");
  assert.equal(f.created[1].status, "In transit / Shipment");
  const { projection, history } = f.seedProjection("target", "2027-03-01", "2027-03-02");
  for (const status of ["In transit / Shipment", " IN TRANSIT/SHIPMENT ", "Blocking Point"]) {
    await f.edit(projection, "2027-03-01", "2027-03-02", status);
    assert.equal(projection.actionStatus, status.trim());
    assert.equal(history.status, status.trim());
  }
  await assert.rejects(f.edit(projection, "2027-03-01", "2027-03-02", "Unknown"), /not allowed/);
});
