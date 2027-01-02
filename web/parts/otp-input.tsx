import { Fragment, useRef, useState, type ComponentProps } from 'react';
import './otp-input.css';

interface OtpInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'onSelect' | 'onClick' | 'type' | 'size'> {
  /** What is in the cells, without a space. */
  value: string;
  length: number;
  /** A gap after so many, as the code is written where it is read. */
  group: number;
  /** Everything that was typed or pasted, also what is longer than the code: a whole link, say. */
  onChange: (typed: string) => void;
}

/** A short code, a cell for each letter. One real field lies under all of them, so pasting, the keyboard of a phone and the codes it offers work as in any other. */
export function OtpInput({ value, length, group, onChange, ...its }: OtpInputProps) {
  const cells = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<[from: number, to: number] | null>(null);
  const look = ({ selectionStart, selectionEnd }: HTMLInputElement) => setAt([selectionStart ?? 0, selectionEnd ?? 0]);
  return (
    <span className="otp-input" dir="ltr">
      <input
        {...its} type="text" value={value} onChange={(event) => onChange(event.target.value)}
        onSelect={({ currentTarget }) => look(currentTarget)} onFocus={(event) => { look(event.currentTarget); its.onFocus?.(event); }} onBlur={(event) => { setAt(null); its.onBlur?.(event); }}
        // A whole code or a link takes the place of what stands there: put in the middle of a wrong code it would be a mixture of both.
        onPaste={(event) => {
          const text = event.clipboardData.getData('text');
          if (text.replaceAll(/[\s-]/g, '').length < length) return;
          event.preventDefault();
          onChange(text);
        }}
        // The letters of the field are not where the cells are: a press on one means the letter in it. What was chosen by drawing over it stays chosen.
        onClick={({ currentTarget, clientX }) => {
          if (currentTarget.selectionStart !== currentTarget.selectionEnd) return;
          const hit = [...cells.current!.querySelectorAll('i')].findIndex((cell) => clientX < cell.getBoundingClientRect().right);
          if (hit >= 0 && hit < value.length) currentTarget.setSelectionRange(hit, hit + 1);
          else currentTarget.setSelectionRange(value.length, value.length);
          look(currentTarget);
        }}
      />
      <span ref={cells} aria-hidden="true">
        {Array.from({ length }, (_, index) => (
          <Fragment key={index}>
            {index > 0 && index % group === 0 && <b />}
            <i data-at={(at && (at[0] === at[1] ? index === Math.min(at[0], length - 1) : index >= at[0] && index < at[1])) || undefined}>{value[index]}</i>
          </Fragment>
        ))}
      </span>
    </span>
  );
}
