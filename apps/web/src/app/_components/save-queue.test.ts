import { describe, expect, it, vi } from "vitest"
import {
  applyPatches,
  createSaveQueue,
  failureOf,
  GIVE_UP_MS,
  RETRY_DELAYS_MS,
  savingText,
  type SaveQueue,
} from "./save-queue"

type Data = { voices: string[] }
const server: Data = { voices: ["Trumpet 1"] }
const add = (name: string) => (d: Data) => ({ voices: [...d.voices, name] })
const noAnswer = () => new TypeError("Failed to fetch")

/** A queue whose waits pass at once, on a clock that moves with them. */
function testQueue() {
  let time = 0
  const waits: number[] = []
  const queue = createSaveQueue({
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms)
      time += ms
    },
  })
  return { queue, waits }
}

/** A save that ends when the test says so. */
function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const shown = (queue: SaveQueue, view: string) => applyPatches(server, queue.viewState<Data>(view).patches).voices

describe("save queue", () => {
  it("shows a change at once and counts it while it saves", async () => {
    const { queue } = testQueue()
    const save = deferred()
    queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: () => save.promise })
    expect(shown(queue, "set:a")).toEqual(["Trumpet 1", "A"])
    expect(queue.status()).toEqual({ running: 1, retrying: false, error: null })
    save.resolve()
    await queue.settled()
    expect(queue.status().running).toBe(0)
  })

  it("runs one save at a time, in the order they were made", async () => {
    const { queue } = testQueue()
    const first = deferred()
    const order: string[] = []
    queue.add("set:a", null, { failText: "x", run: () => (order.push("first"), first.promise) })
    queue.add("set:b", null, { failText: "x", run: async () => void order.push("second") })
    await Promise.resolve()
    expect(order).toEqual(["first"])
    first.resolve()
    await queue.settled()
    expect(order).toEqual(["first", "second"])
  })

  it("keeps a saved change until new server data shows it, then lets it go", async () => {
    const { queue } = testQueue()
    queue.show("set:a", server)
    queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: async () => undefined })
    await queue.settled()
    queue.show("set:a", server)
    expect(shown(queue, "set:a")).toContain("A")
    expect(queue.viewState("set:a").needsRefresh).toBe(true)
    queue.show("set:a", { voices: [] })
    expect(queue.viewState("set:a")).toMatchObject({ patches: [], needsRefresh: false })
  })

  it("does not let go of a change still on its way when a render comes", async () => {
    const { queue } = testQueue()
    const save = deferred()
    queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: () => save.promise })
    queue.show("set:a", { voices: [] })
    expect(shown(queue, "set:a")).toContain("A")
    save.resolve()
    await queue.settled()
  })

  it("asks for one refresh, when the last save of the page is in", async () => {
    const { queue } = testQueue()
    const second = deferred()
    queue.add("set:a", null, { failText: "x", run: async () => undefined })
    queue.add("set:a", null, { failText: "x", run: () => second.promise })
    await vi.waitFor(() => expect(queue.status().running).toBe(1))
    expect(queue.viewState("set:a").needsRefresh).toBe(false)
    second.resolve()
    await queue.settled()
    expect(queue.viewState("set:a").needsRefresh).toBe(true)
  })

  it("gives the same view state back until something in it changes", async () => {
    const { queue } = testQueue()
    queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: async () => undefined })
    await queue.settled()
    const before = queue.viewState("set:a")
    queue.add("set:b", null, { failText: "x", run: async () => undefined })
    await queue.settled()
    expect(queue.viewState("set:a")).toBe(before)
  })

  describe("a no from the server", () => {
    it("undoes the change and says which set it is about", async () => {
      const { queue } = testQueue()
      const about = { label: "Loch Lomond", href: "/notesett/a" }
      queue.add<Data, { error: string }>("set:a", about, {
        failText: "Kunne ikke lagre.",
        patch: add("A"),
        run: async () => ({ error: "Skriv et navn på stemmen." }),
      })
      queue.add<Data, void>("set:a", about, { failText: "x", patch: add("B"), run: async () => undefined })
      // The second change was made before the first failed, so the error stays.
      await queue.settled()
      expect(shown(queue, "set:a")).toEqual(["Trumpet 1", "B"])
      expect(queue.status().error).toEqual({ text: "Skriv et navn på stemmen.", view: "set:a", about })
      queue.dismissError()
      expect(queue.status().error).toBeNull()
    })

    it("is not tried again when the action throws", async () => {
      const { queue, waits } = testQueue()
      const run = vi.fn(async () => {
        throw Object.assign(new Error("Fant ikke siden"), { digest: "1" })
      })
      queue.add("set:a", null, { failText: "x", run })
      await queue.settled()
      expect(run).toHaveBeenCalledTimes(1)
      expect(waits).toEqual([])
      expect(queue.status().error?.text).toBe("Fant ikke siden")
    })

    it("is not shown twice when the caller showed it", async () => {
      const { queue } = testQueue()
      const onFailed = vi.fn(() => true)
      queue.add("set:a", null, { failText: "Kunne ikke lagre.", run: async () => ({ error: "Nei" }), onFailed })
      await queue.settled()
      expect(onFailed).toHaveBeenCalledWith("Nei")
      expect(queue.status().error).toBeNull()
    })
  })

  describe("no answer from the server", () => {
    it("sends the save again and holds the ones behind it", async () => {
      const { queue, waits } = testQueue()
      const order: string[] = []
      let tries = 0
      queue.add<Data, void>("set:a", null, {
        failText: "x",
        patch: add("A"),
        run: async () => {
          order.push("first")
          if (++tries < 4) throw noAnswer()
        },
      })
      queue.add("set:a", null, { failText: "x", run: async () => void order.push("second") })
      await queue.settled()
      expect(order).toEqual(["first", "first", "first", "first", "second"])
      expect(waits).toEqual([1_000, 2_000, 5_000])
      expect(queue.status().error).toBeNull()
      expect(shown(queue, "set:a")).toContain("A")
    })

    it("says so while it tries again", async () => {
      const waiting = deferred()
      const queue = createSaveQueue({ sleep: () => waiting.promise })
      let tries = 0
      queue.add("set:a", null, {
        failText: "x",
        run: async () => {
          if (++tries === 1) throw noAnswer()
        },
      })
      await vi.waitFor(() => expect(queue.status().retrying).toBe(true))
      expect(queue.status().running).toBe(1)
      waiting.resolve()
      await queue.settled()
      expect(queue.status()).toEqual({ running: 0, retrying: false, error: null })
    })

    it("gives up after two minutes, undoes the change and says it in our words", async () => {
      const { queue, waits } = testQueue()
      queue.add<Data, void>("set:a", null, {
        failText: "Kunne ikke lagre.",
        patch: add("A"),
        run: async () => {
          throw noAnswer()
        },
      })
      await queue.settled()
      expect(waits.slice(0, 5)).toEqual(RETRY_DELAYS_MS)
      const waited = waits.reduce((sum, ms) => sum + ms, 0)
      expect(waited).toBeLessThanOrEqual(GIVE_UP_MS)
      expect(waited).toBeGreaterThan(GIVE_UP_MS - 15_000)
      expect(shown(queue, "set:a")).toEqual(["Trumpet 1"])
      expect(queue.status().error?.text).toBe("Kunne ikke lagre.")
    })

    it("does not wait two minutes more for each save behind it", async () => {
      const { queue, waits } = testQueue()
      const dead = async () => {
        throw noAnswer()
      }
      for (let i = 0; i < 5; i++) queue.add("set:a", null, { failText: "x", run: dead })
      await queue.settled()
      expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(GIVE_UP_MS)
      expect(queue.status().running).toBe(0)
    })
  })

  describe("leaving the page", () => {
    it("keeps saving, and keeps the change for when the page is shown again", async () => {
      const { queue } = testQueue()
      const save = deferred()
      const leave = queue.enter("set:a")
      queue.show("set:a", server)
      queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: () => save.promise })
      leave()
      save.resolve()
      await queue.settled()
      // Back shows the old data; the change is laid over it, and one refresh follows.
      queue.enter("set:a")
      queue.show("set:a", server)
      expect(shown(queue, "set:a")).toContain("A")
      expect(queue.viewState("set:a").needsRefresh).toBe(true)
    })

    it("keeps a change made while the page is being left", async () => {
      const { queue } = testQueue()
      const leave = queue.enter("set:a")
      queue.show("set:a", server)
      // A name typed a moment ago is sent by the field on its way out.
      queue.add<Data, void>("set:a", null, { failText: "x", patch: add("A"), run: async () => undefined })
      leave()
      await queue.settled()
      queue.enter("set:a")
      queue.show("set:a", server)
      expect(queue.viewState("set:a").needsRefresh).toBe(true)
    })

    it("lets go of the oldest pages left behind", async () => {
      const { queue } = testQueue()
      for (let i = 0; i < 12; i++) {
        const leave = queue.enter(`set:${i}`)
        queue.add<Data, void>(`set:${i}`, null, { failText: "x", patch: add("A"), run: async () => undefined })
        await queue.settled()
        leave()
      }
      expect(queue.viewState("set:0").patches).toHaveLength(0)
      expect(queue.viewState("set:1").patches).toHaveLength(0)
      expect(queue.viewState("set:2").patches).toHaveLength(1)
      expect(queue.viewState("set:11").patches).toHaveLength(1)
    })
  })

  describe("a lightbox over the page", () => {
    it("keeps its verdicts from the page and its refresh until it closes", async () => {
      const { queue } = testQueue()
      const release = queue.hold("set:a")
      queue.add<Data, void>("set:a", null, { failText: null, quiet: true, patch: add("A"), run: async () => undefined })
      await queue.settled()
      expect(queue.viewState("set:a")).toMatchObject({ patches: [], needsRefresh: false })
      release()
      release()
      expect(shown(queue, "set:a")).toContain("A")
      expect(queue.viewState("set:a").needsRefresh).toBe(true)
    })

    it("leaves the verdicts of the lightbox before it on the page", async () => {
      const { queue } = testQueue()
      const save = deferred()
      const closeFirst = queue.hold("set:a")
      queue.add<Data, void>("set:a", null, { failText: null, quiet: true, patch: add("A"), run: () => save.promise })
      closeFirst()
      queue.hold("set:a")
      queue.add<Data, void>("set:a", null, { failText: null, quiet: true, patch: add("B"), run: async () => undefined })
      expect(shown(queue, "set:a")).toEqual(["Trumpet 1", "A"])
      save.resolve()
      await queue.settled()
      // One refresh for the first, and none for each verdict given after it.
      expect(queue.viewState("set:a").needsRefresh).toBe(true)
      queue.show("set:a", server)
      expect(queue.viewState("set:a").needsRefresh).toBe(false)
    })

    it("does not hold back a change that is not quiet", async () => {
      const { queue } = testQueue()
      queue.hold("set:a")
      queue.add<Data, void>("set:a", null, { failText: null, patch: add("A"), run: async () => undefined })
      await queue.settled()
      expect(shown(queue, "set:a")).toContain("A")
      expect(queue.viewState("set:a").needsRefresh).toBe(true)
    })
  })

  it("resolves settled at once when nothing is on its way", async () => {
    await expect(testQueue().queue.settled()).resolves.toBeUndefined()
  })
})

describe("savingText", () => {
  it("says how many, and that it tries again", () => {
    expect(savingText({ running: 0, retrying: false })).toBeNull()
    expect(savingText({ running: 1, retrying: false })).toBe("Lagrer …")
    expect(savingText({ running: 3, retrying: false })).toBe("Lagrer 3 endringer …")
    expect(savingText({ running: 3, retrying: true })).toBe("Prøver igjen …")
  })
})

describe("failureOf", () => {
  it("reads failure from an answer", () => {
    expect(failureOf(undefined)).toBeNull()
    expect(failureOf({ ok: true })).toBeNull()
    expect(failureOf({ error: "Nei" })).toBe("Nei")
    expect(failureOf({ ok: false, error: { code: 1 } })).toBe("")
  })
})
