import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { connectionNameShown, hiddenConnectorIds, withConnectionNameShown } from "./connection-names.ts";

describe("connection names on the preset", () => {
  it("shows a name until that connection is unchecked", () => {
    assert.equal(connectionNameShown([], 10), true);
    assert.equal(connectionNameShown([10], 10), false);
    assert.equal(connectionNameShown([10], 0), true);
    assert.equal(connectionNameShown([10], null), true);
  });

  it("keeps only connector ids and drops a connection when it is checked again", () => {
    assert.deepEqual(hiddenConnectorIds([10, "Input tip", 10, 99, -1, 4.2]), [10]);
    assert.deepEqual(withConnectionNameShown([4], 10, false), [4, 10]);
    assert.deepEqual(withConnectionNameShown([4, 10], 10, true), [4]);
  });
});
