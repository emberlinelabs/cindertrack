import { Component, type ReactNode } from 'react';
import { LostForGood } from '../live/until-there.ts';
import { tell } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';

interface HeldProps { children: ReactNode; /** With another one it is tried anew by itself. */ of: string; /** Of something small: it stays where it is, and a press on it says what is wrong. */ button?: ReactNode }

/** A page that breaks takes no other with it: it says so in its own place, and the rest of the app goes on. */
export class Held extends Component<HeldProps, { error: Error | null; of: string }> {
  override state = { error: null, of: this.props.of };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  static getDerivedStateFromProps(props: HeldProps, state: { error: Error | null; of: string }) {
    return props.of === state.of ? null : { error: null, of: props.of };
  }
  override render() {
    const { error } = this.state as { error: Error | null };
    if (!error) return this.props.children;
    if (this.props.button) return <span className="over-of" onClick={() => tell(() => error.message)}>{this.props.button}</span>;
    return (
      <div className="held">
        <Notice level="trouble" name={t('frame.broke')} answers={<Button label={t('state.tryAgain')} onPress={() => ((error as Error) instanceof LostForGood ? location.reload() : this.setState({ error: null }))} />}>{error.message}</Notice>
      </div>
    );
  }
}
