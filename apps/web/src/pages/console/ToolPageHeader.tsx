/**
 * Headings for the former /admin pages mounted as Console tools.
 *
 * Inside the Console, ConsoleShell tells each tool its section and its own
 * name (STAFF_SECTIONS / STAFF_TOOLS), so the page reads
 * "Console / Billing / Plans & add-ons" with the tool name as its title.
 * Mounted anywhere else (SMS providers also live in the SMS app), the page
 * keeps the header it passes in.
 */
import React from 'react';
import { PageHeader, type Crumb } from '../../components/PageHeader.js';

export interface ConsoleToolInfo {
  section: { label: string; path: string };
  tool: { label: string; path: string };
}

export const ConsoleToolContext = React.createContext<ConsoleToolInfo | null>(null);

/** Split a name for PageHeader: the final word is the accented one, case kept, trailing period dropped. */
export function splitHeading(text: string): { titlePlain: string; titleEm: string } {
  const words = text.trim().replace(/\.+$/, '').split(/\s+/);
  const titleEm = words.pop() ?? '';
  return { titlePlain: words.join(' '), titleEm };
}

type Props = React.ComponentProps<typeof PageHeader>;

export function ToolPageHeader(props: Props) {
  const tool = React.useContext(ConsoleToolContext);
  if (!tool) return <PageHeader {...props} />;
  const crumbs: Crumb[] = [
    { label: 'Console', to: '/console' },
    { label: tool.section.label, to: tool.section.path },
    { label: tool.tool.label },
  ];
  return <PageHeader {...props} title={undefined} crumbs={crumbs} {...splitHeading(tool.tool.label)} />;
}
