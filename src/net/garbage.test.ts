import { describe, expect, it } from "vitest";
import { GarbageQueue } from "./garbage";

describe("GarbageQueue", () => {
  it("accumulates pending garbage", () => {
    const q = new GarbageQueue();
    q.enqueue(2, 3);
    q.enqueue(3, 1);
    expect(q.pendingTotal()).toBe(5);
  });

  it("counter cancels pending FIFO and forwards the remainder", () => {
    const q = new GarbageQueue();
    q.enqueue(2, 0);
    q.enqueue(3, 1);
    // Outgoing 4 cancels the 2 and 2 of the next 3; 0 forwarded.
    expect(q.counter(4)).toBe(0);
    expect(q.pendingTotal()).toBe(1);
  });

  it("counter forwards leftover when attack exceeds pending", () => {
    const q = new GarbageQueue();
    q.enqueue(2, 0);
    expect(q.counter(5)).toBe(3);
    expect(q.pendingTotal()).toBe(0);
  });

  it("flush empties and returns pending lines", () => {
    const q = new GarbageQueue();
    q.enqueue(1, 4);
    q.enqueue(2, 7);
    const flushed = q.flush();
    expect(flushed).toEqual([{ amount: 1, column: 4 }, { amount: 2, column: 7 }]);
    expect(q.pendingTotal()).toBe(0);
  });
});
