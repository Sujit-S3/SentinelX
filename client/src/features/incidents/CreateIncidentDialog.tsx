import { useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { Button } from '../../components/Button';
import { SelectField, TextField } from '../../components/form';
import { ApiError } from '../../lib/api/errors';
import { toast } from '../../lib/toast/store';
import { useCreateIncident } from './hooks';
import type { AlertSeverity, Incident } from '../../types/api';

const SEVERITIES: AlertSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function CreateIncidentDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (incident: Incident) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<AlertSeverity>('MEDIUM');
  const [error, setError] = useState<string | null>(null);
  const createIncident = useCreateIncident();

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    createIncident.mutate(
      { title, description, severity },
      {
        onSuccess: (incident) => {
          toast.success('Incident created.');
          onCreated(incident);
        },
        onError: (err) =>
          setError(err instanceof ApiError ? err.message : 'Unable to create incident.'),
      },
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-incident-title"
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
    >
      <motion.button
        aria-label="Close"
        className="absolute inset-0 bg-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.15 }}
        onClick={onClose}
      />
      <motion.form
        onSubmit={handleSubmit}
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="relative flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-surface-elevated p-6 shadow-lg"
      >
        <h2 id="create-incident-title" className="font-display text-lg font-semibold text-text">
          Create incident
        </h2>
        <p className="-mt-2 text-xs text-muted">
          For opening an investigation not tied to a specific alert — to link an alert, promote it
          directly instead.
        </p>

        {error && (
          <p
            role="alert"
            className="rounded-md border border-high/25 bg-high-soft px-3 py-2 text-sm text-high"
          >
            {error}
          </p>
        )}

        <TextField
          label="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          maxLength={200}
        />
        <TextField
          label="Description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
        />
        <SelectField
          label="Severity"
          value={severity}
          onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
        >
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>

        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={createIncident.isPending}>
            Create
          </Button>
        </div>
      </motion.form>
    </div>
  );
}
