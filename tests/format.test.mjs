import assert from "node:assert/strict";
import { test } from "node:test";
import { boldParts } from "../src/format.js";

test("Korean labels render as bold even without whitespace after the closing marker", () => {
  assert.deepEqual(boldParts("**바꿔볼 행동:**마지막 말을 천천히 해보세요."), [
    { text: "바꿔볼 행동:", bold: true }, { text: "마지막 말을 천천히 해보세요.", bold: false }
  ]);
});

test("multiple emphases preserve newlines and unmatched markers", () => {
  const parts = boldParts("**관찰:** 좋아요.\n**다음:** 한 박자 쉬기\n미완성 **표시");
  assert.equal(parts.filter(part => part.bold).length, 2);
  assert.equal(parts.map(part => part.text).join(""), "관찰: 좋아요.\n다음: 한 박자 쉬기\n미완성 **표시");
});

test("HTML-like model output remains literal text, including inside emphasis", () => {
  const parts = boldParts('**<img src=x onerror=alert(1)>**\n<script>alert(1)</script>');
  assert.equal(parts[0].text, '<img src=x onerror=alert(1)>');
  assert.equal(parts[1].text, '\n<script>alert(1)</script>');
});
