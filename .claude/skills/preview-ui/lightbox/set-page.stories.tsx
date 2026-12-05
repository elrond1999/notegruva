/**
 * The top of a note set's page (notesett/[id]) built from the real parts, for
 * checking the phone layout (globals.css, "A note set's page on a phone").
 * The action bar here copies the markup in note-set-detail.tsx, which pulls in
 * too much to render whole; change both together. Only this harness can load
 * these parts, since they import server actions (see ../SKILL.md).
 */
import { Button, Flex, Text } from "@radix-ui/themes";
import { ApprovalControls } from "../../../../apps/web/src/app/notesett/[id]/_components/approval-controls";
import { FeedbackButton } from "../../../../apps/web/src/app/notesett/[id]/_components/feedback-button";
import { MoreActionsButton } from "../../../../apps/web/src/app/notesett/[id]/_components/more-actions-button";
import { NoteSetPanel } from "../../../../apps/web/src/app/notesett/[id]/_components/note-set-panel";
import { StatusLine } from "../../../../apps/web/src/app/notesett/[id]/_components/status-line";
import type { PageEntry } from "../../../../apps/web/src/app/_components/types";
import type { NoteSetStatus } from "../../../../apps/web/src/lib/note-set-status";

export default { title: "Set page" };

const pages = ["cover", "trumpet", "horn"].map((id) => ({
  id,
  name: id,
  cleanStatus: "done",
  updatedAt: "2026-01-01",
  pageCategory: id === "cover" ? "cover" : "instrument",
})) as unknown as PageEntry[];

function Header({
  status,
  approved,
  title,
  arranger,
  warning,
}: {
  status: NoteSetStatus;
  approved: boolean;
  title: string;
  arranger: string[] | null;
  warning: string | null;
}) {
  const uploadReady = approved;
  return (
    <div className="main-content">
      <Flex direction="column" gap="6">
        <Flex align="center" justify="between" gap="3" wrap="wrap">
          <a href="#" className="editorial-eyebrow" style={{ textDecoration: "none" }}>
            ← Notesett
          </a>
          <Flex gap="2" align="center" wrap="wrap">
            <div className="set-primary-actions">
              <ApprovalControls
                noteSetId="set"
                status={status}
                approved={approved}
                disabledReason={null}
                onChange={() => {}}
              />
              <Button
                variant="solid"
                color="bronze"
                size="2"
                disabled={!uploadReady}
                className={!uploadReady ? "hide-on-mobile" : undefined}
              >
                Last opp til Styreportalen
              </Button>
            </div>
            <FeedbackButton noteSetId="set" />
            <MoreActionsButton
              noteSetId="set"
              pipelineActive={false}
              allFilesDone
              pages={pages}
              onPipelineReprocessStart={() => {}}
              onMarkPagesReprocessing={() => {}}
            />
          </Flex>
        </Flex>
        <StatusLine
          status={status}
          detail={null}
          warning={warning}
          approval={approved ? { approvedAt: "2026-11-19T12:00:00Z", approvedBy: "Kari" } : null}
        />
        <NoteSetPanel
          noteSetId="set"
          initialTitle={title}
          initialComposer={null}
          initialLyricist={null}
          initialArranger={arranger}
          initialRecordingArtist={null}
          initialMetadata={null}
          pipelineStatus="done"
          pages={pages}
          stripPages={pages}
          jobs={[]}
          splitPagesAccumulated={0}
          uploadStats={{ uploadedBytes: 0, totalBytes: 0, filesUploaded: 0, totalFiles: 0, complete: true }}
          coverFileId="cover"
          onPipelineReprocessStart={() => {}}
        />
        <Text size="2" color="gray">
          …sidene
        </Text>
      </Flex>
    </div>
  );
}

export const ReadyWithWarning = () => (
  <Header
    status="voices_complete"
    approved={false}
    title="Kleine Speelmuziek"
    arranger={null}
    warning="19 sider uten stemme"
  />
);

export const Approved = () => (
  <Header
    status="approved"
    approved
    title="The Hunchback of Notre Dame"
    arranger={["Johan de Meij"]}
    warning={null}
  />
);
