import { expect, it } from "bun:test";
import { Router } from "../../../src";
import { regexKeys } from "../../../src/core/path-pattern";
import { toMilliseconds } from "../../../src/utils/duration";
import { parseIp } from "../../../src/utils/ip";

it("keeps capture indexes after escaped brackets and literal parentheses", () => {
  expect(regexKeys(/[\]()]+\(foo\)(?<id>\d+)(?:x)(y)/)).toEqual(["id", "0"]);
});

it("parses spaced durations and rejects trailing junk", () => {
  expect(toMilliseconds(" 1.5  HOURS ", "duration")).toBe(5_400_000);
  expect(toMilliseconds(" 12 ", "duration")).toBe(12);
  expect(() => toMilliseconds("1  min!", "duration")).toThrow(TypeError);
});

it("handles zone identifiers and mixed IPv6 notation", () => {
  expect(parseIp("fe80::1%en0")).toEqual(parseIp("fe80::1"));
  expect(parseIp("::ffff:192.0.2.1")).toEqual(parseIp("192.0.2.1"));
  expect(parseIp("2001:db8::192.0.2.1")).toEqual(parseIp("2001:db8::c000:201"));
});

it("supports the Express router factory and derived constructors", () => {
  class SubRouter extends Router {}
  expect(Router()).toBeInstanceOf(Router);
  expect(new SubRouter()).toBeInstanceOf(SubRouter);
  expect(new SubRouter()).toBeInstanceOf(Router);
});
