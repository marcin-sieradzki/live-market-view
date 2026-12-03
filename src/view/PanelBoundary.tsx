import { Button } from '@ui-sdk/react/button'
import { Component, type ReactNode } from 'react'
import { cn } from './cn.ts'
import { CrashProbe, mendPanel, type Panel } from './test-hooks.ts'

interface Props {
  panel: Panel
  /** The panel's name, as its region is labelled. */
  label: string
  /** Sizes the error box like the panel it replaces. */
  className?: string
  children: ReactNode
}

/**
 * One panel's error boundary (ADR 0007): a crash shows an error inside that panel, and the rest
 * of the app keeps running. Nothing is announced, as only Connection state and Gaps are (ADR 0014).
 */
export class PanelBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown) {
    console.warn(`The ${this.props.panel} panel crashed`, error)
  }

  retry = () => {
    mendPanel(this.props.panel)
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    const { panel, label, className, children } = this.props
    if (!error) {
      return (
        <>
          <CrashProbe panel={panel} />
          {children}
        </>
      )
    }
    return (
      <section
        aria-label={label}
        data-panel-error={panel}
        className={cn(
          'flex flex-col items-center justify-center gap-2 rounded-[10px] border border-hair bg-panel p-4 text-center text-[13px]',
          className,
        )}
      >
        <p className="m-0 font-medium text-fg">The {label.toLowerCase()} stopped working.</p>
        <p className="font-number m-0 text-[11.5px] text-mut">{error.message}</p>
        <Button
          onClick={this.retry}
          className="h-8 rounded-[9px] border border-hair bg-raise px-3 text-[13px] text-fg"
        >
          Try again
        </Button>
      </section>
    )
  }
}
