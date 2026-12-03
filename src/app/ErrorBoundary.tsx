import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
}

/**
 * Last line of defence: a render error must never leave a blank screen at the
 * counter. Local sales are already in IndexedDB; reloading is safe.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // No stack trace, PIN or customer data in production logs.
    console.error('Drahmi render error', {
      message: error.message,
      componentStack: info.componentStack?.slice(0, 400),
    })
  }

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children
    return (
      <main className="grid min-h-svh place-items-center bg-background px-6">
        <div
          role="alert"
          className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-card p-5 shadow-card"
        >
          <div className="flex flex-col gap-1.5">
            <h1 className="text-h3 font-semibold">Quelque chose s’est mal passé</h1>
            <p className="text-caption leading-snug text-muted-foreground">
              Vos ventes locales sont conservées sur l’iPhone. Rechargez l’application pour
              continuer.
            </p>
            <p dir="rtl" className="text-[0.75rem] leading-snug text-muted-foreground">
              مبيعاتك المحفوظة على الهاتف بأمان. أعد تحميل التطبيق للمتابعة.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex h-12 items-center justify-center rounded-xl bg-fayda text-body font-semibold text-white"
          >
            Recharger l’application
          </button>
        </div>
      </main>
    )
  }
}
