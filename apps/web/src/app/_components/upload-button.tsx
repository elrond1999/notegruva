"use client";

import { Button, DropdownMenu, Flex, Text } from "@radix-ui/themes";
import type { SyncPages } from "./external-sync";

/** Asked before "Last opp alle stemmer" starts. */
export const UPLOAD_ALL_CONFIRM =
  "Laste opp alle stemmene med alle sidene, også de som ikke er godkjent?\n\n" +
  "Sider ingen har sett over kan ha feil stemme eller mangle. Det er lettere å rette dem i Notegruva før opplastingen enn i Styreportalen etterpå.";

/**
 * An upload to Styreportalen. The button sends each voice with only its
 * approved pages, so nothing unchecked goes up by accident. The arrow beside
 * it holds "Last opp alle stemmer" (every voice, approved or not), with a
 * warning in the menu and a confirm before it starts.
 */
export function UploadButton({
  label,
  disabled,
  title,
  className,
  approvedDisabledReason,
  allNote,
  onStart,
}: {
  label: string;
  /** Both choices disabled (the whole upload cannot run now). */
  disabled: boolean;
  title?: string;
  className?: string;
  /** Why the main button (approved voices only) cannot run, e.g. no voice is approved yet. The menu still works. */
  approvedDisabledReason?: string | null;
  /** Under "Last opp alle stemmer", e.g. "34 av 44 sider er godkjent". */
  allNote?: string;
  onStart: (pages: SyncPages) => void;
}) {
  const approvedBlocked = approvedDisabledReason != null;
  const startAll = () => {
    if (window.confirm(UPLOAD_ALL_CONFIRM)) onStart("all");
  };
  return (
    <Flex className={["upload-split", className].filter(Boolean).join(" ")} gap="0" align="center">
      <Button
        variant="solid"
        color="bronze"
        size="2"
        disabled={disabled || approvedBlocked}
        title={
          disabled
            ? title
            : (approvedDisabledReason ?? "Laster opp de godkjente sidene i hver stemme")
        }
        onClick={() => onStart("approved")}
        style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
      >
        {label}
      </Button>
      <DropdownMenu.Root>
        {/* The trigger needs `disabled` too: it sets `data-disabled` on the
            button, which is what Radix styles as disabled. Without it the
            button is disabled but looks active. */}
        <DropdownMenu.Trigger disabled={disabled}>
          <Button
            variant="solid"
            color="bronze"
            size="2"
            disabled={disabled}
            title={disabled ? title : "Flere valg for opplastingen"}
            aria-label="Flere valg for opplastingen"
            style={{
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              marginLeft: 1,
              paddingLeft: "var(--space-2)",
              paddingRight: "var(--space-2)",
            }}
          >
            <DropdownMenu.TriggerIcon />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item onSelect={startAll} style={{ height: "auto" }}>
            <Flex direction="column" py="1" style={{ maxWidth: 300 }}>
              <Text size="2">Last opp alle stemmer</Text>
              <Text size="1" color="orange">
                Også stemmer som ikke er godkjent. Rett heller sidene i Notegruva først.
              </Text>
              {allNote && (
                <Text size="1" color="gray">
                  {allNote}
                </Text>
              )}
            </Flex>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </Flex>
  );
}
