import { describe, expect, it, vi } from "vitest";
import { accountPath, parseAccountPath, takeTokenFromLocation, tokenFromHash } from "./routes";

const TOKEN = "a".repeat(64);

describe("account routes", () => {
  it("maps /account/* paths to pages", () => {
    expect(parseAccountPath("/account/login")).toBe("login");
    expect(parseAccountPath("/account/register")).toBe("register");
    expect(parseAccountPath("/account/forgot")).toBe("forgot");
    expect(parseAccountPath("/account/reset")).toBe("reset");
    expect(parseAccountPath("/account/verify/")).toBe("verify");
    expect(parseAccountPath("/account")).toBe("login");
    expect(parseAccountPath("/account/")).toBe("login");
  });

  it("ignores everything else", () => {
    const others = ["/", "/index.html", "/accounts/login", "/account/admin", "/account/login/x", "/accountlogin", "/x/account/login"];
    for (const p of others) expect(parseAccountPath(p)).toBeNull();
  });

  it("respects a sub-path base", () => {
    expect(parseAccountPath("/game/account/reset", "/game/")).toBe("reset");
    expect(parseAccountPath("/account/reset", "/game/")).toBeNull();
    expect(accountPath("verify", "/game/")).toBe("/game/account/verify");
    expect(accountPath("login")).toBe("/account/login");
    expect(accountPath("forgot", "game")).toBe("/game/account/forgot");
  });

  it("reads only well-formed tokens from the fragment", () => {
    expect(tokenFromHash(`#token=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash(`token=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash(`#x=1&token=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash("")).toBeNull();
    expect(tokenFromHash("#")).toBeNull();
    expect(tokenFromHash(`#token=${TOKEN.slice(1)}`)).toBeNull();
    expect(tokenFromHash(`#token=${"A".repeat(64)}`)).toBeNull();
    expect(tokenFromHash(`#token=${TOKEN}0`)).toBeNull();
    expect(tokenFromHash("#token=<script>")).toBeNull();
  });

  it("removes the fragment from the URL right after reading it", () => {
    const history = { state: { k: 1 }, replaceState: vi.fn() };
    const token = takeTokenFromLocation({ hash: `#token=${TOKEN}`, pathname: "/account/verify", search: "" }, history);
    expect(token).toBe(TOKEN);
    expect(history.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/account/verify");
    // A malformed fragment is removed too.
    history.replaceState.mockClear();
    expect(takeTokenFromLocation({ hash: "#token=bad", pathname: "/account/reset", search: "?a=1" }, history)).toBeNull();
    expect(history.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/account/reset?a=1");
    history.replaceState.mockClear();
    expect(takeTokenFromLocation({ hash: "", pathname: "/account/reset", search: "" }, history)).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });
});
