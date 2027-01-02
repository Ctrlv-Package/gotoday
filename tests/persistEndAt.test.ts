import {test} from "node:test";
import assert from "node:assert/strict";
import {saveEvent} from "../lib/ingestion/persist";

test("diagnostic: persist module imports and saveEvent exists",()=>{
 assert.equal(typeof saveEvent,"function");
});
