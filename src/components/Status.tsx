import { STATUS_LABEL, STATUSES, type Status } from '../lib/types';

export function StatusLabel({ status }: { status: Status }) {
  return (
    <span className="status-label">
      <span className="led" data-status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function StatusPicker({ value, onChange }: { value: Status; onChange: (s: Status) => void }) {
  return (
    <div className="status-picker" role="group" aria-label="Discovery status">
      {STATUSES.map((s) => (
        <button key={s} type="button" aria-pressed={value === s} onClick={() => value !== s && onChange(s)}>
          <span className="led" data-status={s} />
          {STATUS_LABEL[s]}
        </button>
      ))}
    </div>
  );
}
