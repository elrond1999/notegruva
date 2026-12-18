"use client"

import type { ReactNode } from "react"
import { Button } from "@radix-ui/themes"

export type FilterChipColor = "gray" | "amber" | "red" | "orange" | "green" | "bronze"

/**
 * One filter pill with its count, the one look every filter bar in the app
 * uses (the home page's status chips, a set's voice chips). Soft and round
 * in its own colour; the picked one keeps that colour and gets a ring a
 * little out from it (`.filter-chip` in globals.css), so it stands out from
 * the rest without reading as another kind of button.
 */
export function FilterChip({
  label,
  count,
  color,
  pressed,
  hint,
  onClick,
}: {
  label: ReactNode
  count: number
  color: FilterChipColor
  pressed: boolean
  hint?: string | null
  onClick: () => void
}) {
  return (
    <Button
      size="1"
      radius="full"
      variant="soft"
      color={color}
      className="filter-chip"
      style={pressed ? { fontWeight: 600 } : undefined}
      aria-pressed={pressed}
      title={hint ?? undefined}
      onClick={onClick}
    >
      {label}
      <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{count}</span>
    </Button>
  )
}
