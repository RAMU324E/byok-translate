import type { ComponentChildren, JSX, Ref } from "preact";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectProps {
  id?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  selectRef?: Ref<HTMLSelectElement>;
}

export function Select({
  id,
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
  selectRef,
}: SelectProps): JSX.Element {
  return (
    <select
      ref={selectRef}
      id={id}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {options.map((option) => (
        <option
          key={option.value}
          value={option.value}
          disabled={option.disabled}
        >
          {option.label}
        </option>
      ))}
    </select>
  );
}

interface ToggleProps {
  checked: boolean;
  label: string;
  ariaLabel?: string;
  hideLabel?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function Toggle({
  checked,
  label,
  ariaLabel,
  hideLabel,
  onChange,
  disabled,
}: ToggleProps): JSX.Element {
  return (
    <label class="ui-toggle">
      {!hideLabel && <span class="ui-toggle-label">{label}</span>}
      <span class="ui-toggle-control">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel ?? label}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <span aria-hidden="true" class="ui-toggle-track" />
      </span>
    </label>
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ComponentChildren;
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: FieldProps): JSX.Element {
  return (
    <div class="ui-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <small>{hint}</small>}
    </div>
  );
}

type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "quiet";
};

export function Button({
  variant = "secondary",
  class: className,
  type = "button",
  ...props
}: ButtonProps): JSX.Element {
  return (
    <button
      {...props}
      type={type}
      class={["ui-button", `ui-button-${variant}`, className]
        .filter(Boolean)
        .join(" ")}
    />
  );
}

interface CardProps {
  title?: string;
  subtitle?: string;
  actions?: ComponentChildren;
  children: ComponentChildren;
}

export function Card({
  title,
  subtitle,
  actions,
  children,
}: CardProps): JSX.Element {
  return (
    <section class="ui-card">
      {(title || actions) && (
        <header class="ui-card-header">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p class="ui-card-subtitle">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}
