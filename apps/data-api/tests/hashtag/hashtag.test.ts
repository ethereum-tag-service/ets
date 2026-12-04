import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { handleTargetCreated } from "../../src/mappings/ETSTarget";
import { mockTargetCreatedEvent } from "../shared/events/ets-target";
import { DEFAULT_TARGET_ID, DEFAULT_TARGET_URI } from "../shared/fixtures";

test("target created uses shared fixtures", () => {
  clearStore();

  const event = mockTargetCreatedEvent();
  handleTargetCreated(event);

  assert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetURI", DEFAULT_TARGET_URI);

  clearStore();
});
