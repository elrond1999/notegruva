import { afterEach, describe, expect, it } from "vitest"
import {
  lifeHeadroom,
  parseCpuLine,
  procProbe,
  resetHeadroomForTests,
  startPageHeadroom,
  type HeadroomProbe,
} from "./headroom"

const MB = 1048576

/** A machine whose readings the test sets by hand. */
function fakeMachine(linux = true) {
  const m = {
    rss: 500 * MB,
    hwm: 500 * MB,
    resets: 0,
    availableMb: 6000,
    busy: 0,
    total: 0,
  }
  const probe: HeadroomProbe = {
    rss: () => m.rss,
    hwm: () => (linux ? m.hwm : null),
    resetHwm: () => {
      if (!linux) return false
      m.resets++
      m.hwm = m.rss
      return true
    },
    memInfo: () => (linux ? { totalMb: 7900, availableMb: m.availableMb } : null),
    cpuTicks: () => (linux ? { busy: m.busy, total: m.total } : null),
    load1: () => 1.234,
  }
  return { m, probe }
}

afterEach(() => resetHeadroomForTests())

describe("startPageHeadroom", () => {
  it("reports the page's exact peak, lowest MemAvailable and CPU use", () => {
    const { m, probe } = fakeMachine()
    m.hwm = 3000 * MB // left over from an earlier page: the reset must drop it
    const end = startPageHeadroom(probe, 60_000)
    expect(m.resets).toBe(1)

    m.hwm = 1500 * MB // the page's own peak, between samples
    m.availableMb = 2500
    m.rss = 900 * MB
    m.busy = 300
    m.total = 400

    expect(end()).toEqual({
      peakRssMb: 1500,
      rssStartMb: 500,
      rssEndMb: 900,
      minAvailableMb: 2500,
      memTotalMb: 7900,
      cpuBusyPct: 75,
      load1: 1.23,
    })
  })

  it("shares one window between overlapping pages, so the second sees the first's peak", () => {
    const { m, probe } = fakeMachine()
    const endA = startPageHeadroom(probe, 60_000)
    const endB = startPageHeadroom(probe, 60_000)
    expect(m.resets).toBe(1) // only the page that starts the busy stretch resets

    m.hwm = 2200 * MB
    expect(endA().peakRssMb).toBe(2200)
    expect(endB().peakRssMb).toBe(2200)

    // Idle again, so the next page starts a fresh window.
    m.rss = 700 * MB
    const endC = startPageHeadroom(probe, 60_000)
    expect(m.resets).toBe(2)
    expect(endC().peakRssMb).toBe(700)
  })

  it("is safe to end twice, and counts the page once", () => {
    const { m, probe } = fakeMachine()
    const endA = startPageHeadroom(probe, 60_000)
    startPageHeadroom(probe, 60_000) // B is still running
    const first = endA()
    expect(endA()).toBe(first)
    // B keeps the window open, so a new page joins it instead of resetting.
    startPageHeadroom(probe, 60_000)
    expect(m.resets).toBe(1)
  })

  it("without /proc keeps the sampled RSS and leaves the Linux-only fields out", () => {
    const { m, probe } = fakeMachine(false)
    const end = startPageHeadroom(probe, 60_000)
    m.rss = 1200 * MB
    expect(end()).toEqual({ peakRssMb: 1200, rssStartMb: 500, rssEndMb: 1200, load1: 1.23 })
  })
})

describe("lifeHeadroom", () => {
  it("keeps the boot's highest RSS and lowest MemAvailable over all pages", () => {
    const { m, probe } = fakeMachine()
    const endA = startPageHeadroom(probe, 60_000)
    m.hwm = 2600 * MB
    m.availableMb = 1800
    endA()
    m.availableMb = 6000
    const endB = startPageHeadroom(probe, 60_000)
    m.hwm = 900 * MB
    endB()
    expect(lifeHeadroom()).toEqual({ peakRssMb: 2600, minAvailableMb: 1800 })
  })

  it("is zero before any page", () => {
    expect(lifeHeadroom()).toEqual({ peakRssMb: 0 })
  })
})

describe("parseCpuLine", () => {
  it("counts idle and iowait as idle, the rest as busy", () => {
    expect(parseCpuLine("cpu  100 5 50 800 20 3 2 0 0 0")).toEqual({ busy: 160, total: 980 })
  })

  it("rejects a per-CPU line or garbage", () => {
    expect(parseCpuLine("cpu0 1 2 3 4 5")).toBeNull()
    expect(parseCpuLine("cpu  a b c d e")).toBeNull()
  })
})

describe.runIf(process.platform === "linux")("procProbe on Linux", () => {
  it("reads real values", () => {
    expect(procProbe.hwm()).toBeGreaterThan(0)
    expect(procProbe.resetHwm()).toBe(true)
    expect(procProbe.memInfo()?.totalMb).toBeGreaterThan(0)
    expect(procProbe.cpuTicks()?.total).toBeGreaterThan(0)
  })
})
