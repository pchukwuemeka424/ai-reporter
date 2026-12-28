import { describe, expect, it } from "vitest";
import { isTelegramBotToken } from "@/lib/telegram/client";
import { collectTelegramUsers } from "@/lib/telegram/discover";

describe("telegram token format", () => {
  it("accepts a typical bot token and rejects unsafe values", () => {
    expect(isTelegramBotToken("123456789:AAHxxxxxxxxxxxxxxxxxxxx")).toBe(true);
    expect(isTelegramBotToken("not-a-token")).toBe(false);
    expect(isTelegramBotToken("123:short")).toBe(false);
    expect(isTelegramBotToken("123456789:AAHxxxx/../../evil")).toBe(false);
  });
});

describe("telegram user discovery", () => {
  it("collects unique private user ids from bot updates", () => {
    const users = collectTelegramUsers([
      {
        update_id: 1,
        message: {
          from: { id: 111, first_name: "Ada", username: "ada" },
          chat: { id: 111, type: "private", first_name: "Ada" },
        },
      },
      {
        update_id: 2,
        callback_query: {
          from: { id: 222, first_name: "Lin" },
          message: { chat: { id: 222, type: "private" } },
        },
      },
      {
        update_id: 3,
        message: {
          from: { id: 999, is_bot: true, first_name: "Bot" },
          chat: { id: -100, type: "group", title: "Team" },
        },
      },
    ]);
    expect(users.map((user) => user.id)).toEqual(["111", "222"]);
    expect(users[0]?.name).toBe("Ada");
  });
});
