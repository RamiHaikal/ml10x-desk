"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { SaveActions } from "@/components/save-actions";
import { StatusLine } from "@/components/status-line";
import { SynthThemeBar } from "@/components/synth-theme-bar";
import { Badge } from "@/components/ui/badge";
import { Button, LinkButton } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { HelpText } from "@/components/ui/help-text";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListRow } from "@/components/ui/list-row";
import { Panel } from "@/components/ui/panel";
import { SectionHeading } from "@/components/ui/section-heading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const TEXT = [
  ["text-2xl", "Page title"],
  ["text-base", "Card title"],
  ["text-sm", "Body, controls, section headings"],
  ["text-xs", "Help text, table heads"],
  ["text-2xs", "Marks on the board, counters"],
] as const;

const BANKS = [
  { value: "0", label: "Bank 1" },
  { value: "1", label: "Bank 2" },
];

function Group({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

const Line = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-3">{children}</div>;

/** The rules behind each piece are in docs/design-system.md. */
export function DesignGallery() {
  const [asking, setAsking] = useState(false);
  const [row, setRow] = useState(0);
  return (
    <main className="flex w-full flex-col gap-4 px-6 py-6" data-design-gallery="">
      <SynthThemeBar />
      <Group title="Text" description="Five sizes. They follow the skin, so none are set in pixels.">
        {TEXT.map(([size, use]) => (
          <p key={size} className={size}>
            {use} <span className="text-muted-foreground">{size}</span>
          </p>
        ))}
      </Group>
      <Group title="Buttons" description="Three heights: sm in toolbars, default everywhere, lg for a screen’s one main step.">
        <Line>
          <Button>Default</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button disabled>Disabled</Button>
          <LinkButton variant="outline" href="#">
            Link
          </LinkButton>
        </Line>
        <Line>
          <Button size="sm" variant="outline">
            Small
          </Button>
          <Button variant="outline">Default</Button>
          <Button size="lg" variant="outline">
            Large
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label="Close">
            <X />
          </Button>
        </Line>
        <SaveActions canSave canDiscard saving={false} onSave={() => setAsking(true)} onDiscard={() => {}} />
      </Group>
      <Group title="Fields" description="A switch applies at once. A checkbox says what a button will include.">
        <Line>
          <Input className="w-48" placeholder="Input" aria-label="Input" />
          <Select items={BANKS} defaultValue="0">
            <SelectTrigger className="w-40" aria-label="Bank">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BANKS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Line>
        <Line>
          <Label>
            <Switch defaultChecked /> Switch
          </Label>
          <Label>
            <Checkbox defaultChecked /> Checked
          </Label>
          <Label>
            <Checkbox /> Unchecked
          </Label>
          <Label>
            <Checkbox disabled /> Disabled
          </Label>
        </Line>
        <HelpText>Help text explains the control above it.</HelpText>
      </Group>
      <Group title="Structure" description="A section heading titles a part of a card. A panel frames an area inside one.">
        <SectionHeading title="Section heading" description="What this part is for." action={<HelpText>11 items</HelpText>} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Panel className="p-3">Muted</Panel>
          <Panel tone="sunken" className="p-3">
            Sunken
          </Panel>
          <Panel tone="floating" className="p-3">
            Floating
          </Panel>
        </div>
        <Panel className="max-w-xs p-2">
          {["Clean Verb", "Big Lead", "Ambient Pad"].map((name, index) => (
            <ListRow key={name} selected={row === index} onClick={() => setRow(index)}>
              {name}
            </ListRow>
          ))}
        </Panel>
      </Group>
      <Group title="Messages" description="Results sit beside the button. Questions open the pop-up.">
        <Line>
          <Badge size="xs" variant="destructive">
            Extra small
          </Badge>
          <Badge>Default</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge size="lg">Large</Badge>
        </Line>
        <StatusLine note={{ tone: "info", text: "Saved to the pedal." }} />
        <StatusLine note={{ tone: "error", text: "Not saved. Connect the pedal and try again." }} />
        <Line>
          <Button variant="outline" onClick={() => setAsking(true)}>
            Ask a question
          </Button>
        </Line>
      </Group>
      <ConfirmDialog
        open={asking}
        title="A question"
        action="Go on"
        other={{ label: "Another way", onSelect: () => setAsking(false) }}
        onConfirm={() => setAsking(false)}
        onCancel={() => setAsking(false)}
      >
        It says what will happen and what cannot be undone.
      </ConfirmDialog>
    </main>
  );
}
