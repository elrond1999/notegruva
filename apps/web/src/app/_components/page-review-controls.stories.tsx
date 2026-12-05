import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useEffect, useState } from "react"
import { Flex, Theme } from "@radix-ui/themes"
import { PageReviewBar, PrintedNameMarker, ReviewDoneToast, ThumbVerdictMark, VerdictBanner, VERDICT_LOOK } from "./page-review-controls"
import { nextVerdict, type PageVerdict, type VerdictKey } from "@/lib/page-verdict"

export default { title: "Page Review Controls" } satisfies Meta

const fakeMenu = (
  <button
    type="button"
    style={{
      background: "rgba(0,0,0,0.55)",
      color: "white",
      border: "1px solid rgba(255,255,255,0.25)",
      borderRadius: 4,
      padding: "7px 12px",
      fontSize: 13,
    }}
  >
    Flere handlinger ▾
  </button>
)

/** The lightbox's dark frame, with a stand-in page in the verdict's colour.
 *  `phone` is 390 wide with the lightbox's touch padding. */
function Frame({
  verdict,
  phone,
  children,
}: {
  verdict: PageVerdict | null
  phone?: boolean
  children: React.ReactNode
}) {
  const look = verdict ? VERDICT_LOOK[verdict] : null
  return (
    <Theme appearance="dark" accentColor="bronze" grayColor="sand" hasBackground={false}>
      <Flex
        direction="column"
        align="center"
        gap="3"
        p={phone ? "2" : "4"}
        style={{ background: "rgb(24, 16, 10)", width: phone ? 390 : 760, boxSizing: "border-box" }}
      >
        <VerdictBanner key={String(verdict)} verdict={verdict} />
        <div
          style={{
            width: phone ? "100%" : 300,
            boxSizing: "border-box",
            height: phone ? 160 : 200,
            padding: 6,
            borderRadius: 8,
            border: `4px solid ${look ? look.color : "var(--accent-a6)"}`,
          }}
        >
          <div
            style={{
              height: "100%",
              background: "#f1ead9",
              borderRadius: 4,
              opacity: verdict === "ignored" ? 0.45 : 1,
            }}
          />
        </div>
        {children}
      </Flex>
    </Theme>
  )
}

const states: Array<PageVerdict | null> = [null, "approved", "rescan", "ignored"]

/** Every verdict as the reviewer sees it. */
export const States: StoryFn = () => (
  <Flex direction="column" gap="3">
    {states.map((v) => (
      <Frame key={String(v)} verdict={v}>
        <PageReviewBar
          verdict={v}
          inSet
          isPreferred
          error={null}
          onKey={() => {}}
          menu={fakeMenu}
        />
      </Frame>
    ))}
  </Flex>
)

/** An older version of a page marked for rescan (it shows the page's
 *  mark), a failed save, and the staging area (only Ignorer). */
export const Edges: StoryFn = () => (
  <Flex direction="column" gap="3">
    <Frame verdict="rescan">
      <PageReviewBar verdict="rescan" inSet isPreferred={false} error={null} onKey={() => {}} menu={fakeMenu} />
    </Frame>
    <Frame verdict={null}>
      <PageReviewBar verdict={null} inSet isPreferred error="Kunne ikke lagre" onKey={() => {}} menu={fakeMenu} />
    </Frame>
    <Frame verdict={null}>
      <PageReviewBar verdict={null} inSet={false} isPreferred error={null} onKey={() => {}} menu={fakeMenu} />
    </Frame>
  </Flex>
)

/** Live: Enter, N and I run the real rule (`nextVerdict`). The line under
 *  the bar lists every key pressed and the verdict after it. */
export const Keys: StoryFn = () => <KeysDemo />

function KeysDemo() {
  const [verdict, setVerdict] = useState<PageVerdict | null>(null)
  const [log, setLog] = useState<string[]>([])
  const press = (key: VerdictKey) =>
    setVerdict((current) => {
      const next = nextVerdict(key, current, { inSet: true })
      const after = next === undefined ? current : next
      setLog((l) => [...l, `${key}→${after ?? "ingen"}`])
      return after
    })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key: VerdictKey | null =
        e.key === "Enter" ? "approve" : e.key === "n" ? "rescan" : e.key === "i" ? "ignore" : null
      if (!key) return
      e.preventDefault()
      press(key)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])
  return (
    <Frame verdict={verdict}>
      <PageReviewBar verdict={verdict} inSet isPreferred error={null} onKey={press} menu={fakeMenu} />
      <div data-testid="log" style={{ color: "white", fontSize: 12 }}>
        {log.join(" · ") || "Trykk Enter, N eller I"}
      </div>
    </Frame>
  )
}

/** The lightbox's menu button on a phone (`MoreActionsMenu`): a bare "⋯". */
const thumbMenu = (
  <button
    type="button"
    className="review-thumb-btn"
    aria-label="Flere handlinger"
    style={{
      background: "transparent",
      color: "rgba(255, 240, 220, 0.75)",
      border: "none",
      borderRadius: 16,
      minWidth: 48,
      minHeight: 52,
      fontSize: 20,
      flexShrink: 0,
    }}
  >
    ⋯
  </button>
)

/** The buttons on a phone: one row for a right thumb, Godkjenn last and
 *  widest, no keys. The last frame is the staging area (only Ignorer). */
export const Touch: StoryFn = () => (
  <Flex direction="column" gap="4">
    {([null, "approved", "rescan", "ignored"] as const).map((verdict) => (
      <Frame key={String(verdict)} verdict={verdict} phone>
        <PageReviewBar
          verdict={verdict}
          inSet
          isPreferred
          error={null}
          onKey={() => {}}
          menu={thumbMenu}
          touch="row"
        />
      </Frame>
    ))}
    <Frame verdict={null} phone>
      <PageReviewBar verdict={null} inSet={false} isPreferred error={null} onKey={() => {}} menu={thumbMenu} touch="row" />
    </Frame>
  </Flex>
)

/** A phone on its side: the buttons in a column beside the page, Godkjenn at
 *  the bottom. */
export const TouchSideways: StoryFn = () => (
  <Theme appearance="dark" accentColor="bronze" grayColor="sand" hasBackground={false}>
    <Flex gap="4" p="2" style={{ background: "rgb(24, 16, 10)", width: 844 }}>
      {([null, "rescan"] as const).map((verdict) => (
        <Flex key={String(verdict)} gap="2" align="center" style={{ height: 360 }}>
          <div
            style={{
              width: 200,
              height: "100%",
              background: "#f1ead9",
              borderRadius: 8,
              border: `3px solid ${verdict ? VERDICT_LOOK[verdict].color : "var(--accent-a6)"}`,
            }}
          />
          <Flex direction="column" gap="2" style={{ width: 170 }}>
            <PageReviewBar
              verdict={verdict}
              inSet
              isPreferred
              error={null}
              onKey={() => {}}
              menu={thumbMenu}
              touch="stacked"
            />
          </Flex>
        </Flex>
      ))}
    </Flex>
  </Theme>
)

/** The marks in the lightbox's thumbnail strip. */
export const ThumbMarks: StoryFn = () => (
  <Flex gap="2" p="4" style={{ background: "rgb(24, 16, 10)" }}>
    {states.map((v) => (
      <div
        key={String(v)}
        style={{ position: "relative", width: 56, height: 74, background: "#f1ead9", borderRadius: 4, opacity: v === "ignored" ? 0.4 : 1 }}
      >
        <ThumbVerdictMark verdict={v} />
      </div>
    ))}
  </Flex>
)

/** "Alle sider er vurdert" in the top left corner, after the verdict that
 *  left no page without one. Press Enter to play it again. */
export const Toast: StoryFn = () => <ToastDemo />

function ToastDemo() {
  const [played, setPlayed] = useState(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return
      e.preventDefault()
      setPlayed((n) => n + 1)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])
  return (
    <Frame verdict="approved">
      <ReviewDoneToast key={played} />
      <PageReviewBar verdict="approved" inSet isPreferred error={null} onKey={() => {}} menu={fakeMenu} />
    </Frame>
  )
}

/**
 * The arrowhead that points at the name a page prints for its part. Beside the
 * paper, in the frame's margin (the usual place), and on the paper itself, as
 * it stands where a page fills the width. In the real lightbox it is placed by
 * `nameMarkPlace`; the harness's title-edge-check.mjs proves where it lands.
 */
export const PrintedName: StoryFn = () => {
  const paper = (name: string, mark: React.ReactNode, right?: boolean) => (
    <div style={{ display: "flex", alignItems: "flex-start", background: "#f1ead9", padding: "0 24px", width: 360, boxSizing: "border-box" }}>
      {!right && <div style={{ marginTop: 22, marginRight: 4 }}>{mark}</div>}
      <div
        style={{
          flex: 1,
          height: 150,
          background: "#fbfaf7",
          padding: "20px 22px",
          font: "700 15px Georgia, serif",
          color: "#1c1c1c",
          textAlign: right ? "right" : "left",
        }}
      >
        {name}
      </div>
      {right && <div style={{ marginTop: 22, marginLeft: 4 }}>{mark}</div>}
    </div>
  )
  return (
    <Flex direction="column" gap="4" p="4" style={{ background: "rgb(24, 16, 10)" }}>
      {paper("Bb CLARINET 2", <PrintedNameMarker side="left" />)}
      {paper("Bb CLARINET 2", <PrintedNameMarker side="right" />, true)}
      <div style={{ position: "relative", width: 312, height: 110, background: "#fbfaf7", padding: "20px 22px", font: "700 15px Georgia, serif", color: "#1c1c1c" }}>
        Bb CLARINET 2
        <div style={{ position: "absolute", left: 4, top: 22, opacity: 0.75 }}>
          <PrintedNameMarker side="left" />
        </div>
      </div>
    </Flex>
  )
}
