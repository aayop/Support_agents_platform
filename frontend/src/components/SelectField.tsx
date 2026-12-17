import { useId, type SelectHTMLAttributes } from "react";

interface Props extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> {
  label: string;
}

export function SelectField({ label, className = "", children, ...props }: Props) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-bold text-ink">
        {label}
      </label>
      <select
        id={id}
        className="h-11 w-full rounded-control border border-ink-20 bg-white px-3 text-ink hover:border-ink-40 disabled:bg-ink-5 disabled:text-ink-60"
        {...props}
      >
        {children}
      </select>
    </div>
  );
}
