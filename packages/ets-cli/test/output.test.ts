import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getOutputFormat,
  isJsonMode,
  isQuietMode,
  renderResult,
  setOutputFormat,
  stripTerminalControls,
} from "../src/output/renderer.js";
import type { CommandResult } from "../src/output/types.js";

describe("output/renderer", () => {
  beforeEach(() => {
    setOutputFormat("text");
  });

  it("defaults to text format", () => {
    expect(getOutputFormat()).toBe("text");
    expect(isJsonMode()).toBe(false);
    expect(isQuietMode()).toBe(false);
  });

  it("switches to json format", () => {
    setOutputFormat("json");
    expect(getOutputFormat()).toBe("json");
    expect(isJsonMode()).toBe(true);
    expect(isQuietMode()).toBe(false);
  });

  it("switches to quiet format", () => {
    setOutputFormat("quiet");
    expect(getOutputFormat()).toBe("quiet");
    expect(isJsonMode()).toBe(false);
    expect(isQuietMode()).toBe(true);
  });

  it("renders JSON to stdout in json mode", () => {
    setOutputFormat("json");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});

    const result: CommandResult = {
      ok: true,
      command: "channel.info",
      data: { name: "ETSChannel", address: "0x1234" },
    };

    renderResult(result);

    expect(spy).toHaveBeenCalledOnce();
    const output = JSON.parse(spy.mock.calls[0][0] as string);
    expect(output.ok).toBe(true);
    expect(output.command).toBe("channel.info");
    expect(output.data.name).toBe("ETSChannel");
    expect(output.data.address).toBe("0x1234");

    spy.mockRestore();
  });

  it("does not print in text mode", () => {
    setOutputFormat("text");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});

    renderResult({ ok: true, command: "test" });

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("does not print in quiet mode", () => {
    setOutputFormat("quiet");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});

    renderResult({ ok: true, command: "test" });

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("renders error results in json mode", () => {
    setOutputFormat("json");
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});

    const result: CommandResult = {
      ok: false,
      command: "channel.add",
      error: { code: "CHANNEL_EXISTS", message: "Channel already exists" },
    };

    renderResult(result);

    const output = JSON.parse(spy.mock.calls[0][0] as string);
    expect(output.ok).toBe(false);
    expect(output.error.code).toBe("CHANNEL_EXISTS");

    spy.mockRestore();
  });

  describe("stripTerminalControls", () => {
    const ESC = "\u001b";
    const CSI = "\u009b";

    it("removes escape sequences' control characters, leaving inert text", () => {
      // Clear screen + red text, as ESC [ and as the one-character C1 form.
      expect(stripTerminalControls(`${ESC}[2J${ESC}[31mowned${ESC}[0m`)).toBe("[2J[31mowned[0m");
      expect(stripTerminalControls(`${CSI}2J${CSI}31mowned`)).toBe("2J31mowned");
      // OSC title-setting sequence ended by BEL.
      expect(stripTerminalControls(`${ESC}]0;title\u0007text`)).toBe("]0;titletext");
    });

    it("removes every C0 control, DEL and every C1 control", () => {
      let all = "";
      for (let code = 0; code <= 0x1f; code += 1) all += `${String.fromCharCode(code)}a`;
      for (let code = 0x7f; code <= 0x9f; code += 1) all += `${String.fromCharCode(code)}b`;
      expect(stripTerminalControls(all)).toBe("a".repeat(32) + "b".repeat(33));
    });

    it("removes line breaks and carriage returns, so a value cannot forge or overwrite a line", () => {
      expect(stripTerminalControls("real\r\n   Owner: 0xforged")).toBe("real   Owner: 0xforged");
      expect(stripTerminalControls("visible\rhidden")).toBe("visiblehidden");
    });

    it("keeps printable text, including the characters next to the removed ranges", () => {
      const text = "https://example.com/日本 Café 😀 ~ �";
      expect(stripTerminalControls(text)).toBe(text);
      expect(stripTerminalControls("")).toBe("");
    });

    it("does not change what JSON mode prints: the value stays intact and escaped", () => {
      setOutputFormat("json");
      const spy = vi.spyOn(console, "log").mockImplementation(() => {});

      renderResult({ ok: true, command: "channel.info", data: { url: `${ESC}[31mx`, description: "a\nb" } });

      const printed = spy.mock.calls[0][0] as string;
      expect(printed).not.toContain(ESC);
      expect(printed).toContain("\\u001b[31mx");
      expect(JSON.parse(printed).data).toEqual({ url: `${ESC}[31mx`, description: "a\nb" });
      spy.mockRestore();
    });
  });
});
