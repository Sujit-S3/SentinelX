import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { CommandIcon } from '../components/icons';

const SHORTCUTS: { keys: string; description: string }[] = [
  {
    keys: 'Ctrl/Cmd + K',
    description: 'Open the command palette to jump to any page or run a quick action',
  },
  { keys: 'Esc', description: 'Close the command palette, a dialog, or a drawer' },
  { keys: 'Enter / Space', description: 'Activate a focused table row' },
];

const FAQS: { question: string; answer: string }[] = [
  {
    question: 'Why can’t I see Users or Audit Logs?',
    answer:
      'Both are restricted to the ADMIN role. Ask an administrator to elevate your account if you need access.',
  },
  {
    question: 'Why is a status button missing on an alert or incident?',
    answer:
      'Only transitions that are currently legal from the resource’s status are shown, and some transitions (like reopening a closed incident) are ADMIN-only. The backend enforces this regardless of what the UI shows.',
  },
  {
    question: 'Why don’t I see live notifications?',
    answer:
      'SentinelX doesn’t have a real-time notification feed yet — check Alerts and Incidents directly for the latest state.',
  },
];

/** Static, honest help content — no live chat or ticketing system exists
 *  behind this page, so it doesn't pretend to offer one. */
export function SupportPage() {
  return (
    <div>
      <PageHeader
        title="Support"
        description="Keyboard shortcuts and answers to common questions."
      />

      <div className="flex flex-col gap-4">
        <Card className="p-6">
          <h2 className="mb-4 flex items-center gap-2 font-display text-sm font-semibold text-text">
            <CommandIcon className="h-4 w-4" /> Keyboard shortcuts
          </h2>
          <ul className="flex flex-col divide-y divide-border">
            {SHORTCUTS.map((s) => (
              <li key={s.keys} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                <span className="text-text-secondary">{s.description}</span>
                <kbd className="shrink-0 rounded border border-border bg-surface-elevated px-2 py-1 font-mono text-xs">
                  {s.keys}
                </kbd>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 font-display text-sm font-semibold text-text">
            Frequently asked questions
          </h2>
          <ul className="flex flex-col divide-y divide-border">
            {FAQS.map((faq) => (
              <li key={faq.question} className="py-3.5 first:pt-0 last:pb-0">
                <p className="text-sm font-medium text-text">{faq.question}</p>
                <p className="mt-1.5 text-sm text-text-secondary">{faq.answer}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
