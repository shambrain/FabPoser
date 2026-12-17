import type { ReactNode } from 'react';

export function SliderRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  testId?: string;
  disabled?: boolean;
  hint?: string;
}) {
  const { label, value, min, max, step, onChange, format, testId, disabled, hint } = props;
  const shown = format ? format(value) : value.toFixed(2);
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className={`slider-row${disabled ? ' is-disabled' : ''}`} title={hint}>
      <div className="slider-head">
        <label htmlFor={testId}>{label}</label>
        <output htmlFor={testId} className="slider-value">
          {shown}
        </output>
      </div>
      <input
        id={testId}
        data-testid={testId}
        className="range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ ['--fill' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
  testId?: string;
}

export function Segmented<T extends string>(props: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  accent?: 'ember' | 'blue';
  disabled?: boolean;
}) {
  const { options, value, onChange, ariaLabel, size = 'md', accent = 'ember', disabled } = props;
  return (
    <div className={`segmented segmented-${size} accent-${accent}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          title={opt.title}
          data-testid={opt.testId}
          className={`segmented-item${value === opt.value ? ' is-active' : ''}`}
          disabled={disabled}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle(props: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  testId?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <button
      id={props.id}
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      data-testid={props.testId}
      disabled={props.disabled}
      className={`toggle${props.checked ? ' is-on' : ''}`}
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function Stepper(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  unit?: string;
  label: string;
  testId?: string;
}) {
  const step = props.step ?? 1;
  const set = (v: number) => props.onChange(Math.max(props.min, Math.min(props.max, v)));
  return (
    <div className="stepper" role="group" aria-label={props.label} data-testid={props.testId}>
      <button
        type="button"
        aria-label={`Decrease ${props.label}`}
        data-testid={props.testId ? `${props.testId}-dec` : undefined}
        onClick={() => set(props.value - step)}
        disabled={props.value <= props.min}
      >
        −
      </button>
      <span className="stepper-value">
        {props.value}
        {props.unit ? ` ${props.unit}` : ''}
      </span>
      <button
        type="button"
        aria-label={`Increase ${props.label}`}
        data-testid={props.testId ? `${props.testId}-inc` : undefined}
        onClick={() => set(props.value + step)}
        disabled={props.value >= props.max}
      >
        +
      </button>
    </div>
  );
}

export function PanelHeader(props: { title: string; right?: ReactNode }) {
  return (
    <div className="panel-header">
      <span className="overline">{props.title}</span>
      {props.right}
    </div>
  );
}

export function Badge(props: { children: ReactNode; tone?: 'neutral' | 'green' | 'amber' | 'blue' | 'red' }) {
  return <span className={`badge badge-${props.tone ?? 'neutral'}`}>{props.children}</span>;
}

export function SectionTitle(props: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="section-title">
      <span className="overline">{props.children}</span>
      {props.right}
    </div>
  );
}
