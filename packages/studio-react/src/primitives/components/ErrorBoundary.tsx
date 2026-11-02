import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * ErrorBoundaryProps wrap a subtree with a fallback shown when a descendant throws
 * during render. `fallback` is a render prop handed a `reset` callback so the
 * fallback can offer a retry that clears the caught error and re-mounts the
 * children; `onError`, when supplied, reports the error (for telemetry or a console
 * trace) without changing what renders.
 */
interface ErrorBoundaryProps {
  /** The subtree the boundary contains a render error to. */
  children: ReactNode;
  /**
   * Renders in the subtree's place once a descendant has thrown, with the `reset` that clears it.
   */
  fallback: (reset: () => void) => ReactNode;
  /** Reports a caught error with React's component stack. It changes nothing that renders. */
  onError?: ((error: Error, info: ErrorInfo) => void) | undefined;
}

/**
 * ErrorBoundaryState holds the caught error, or null while the subtree renders
 * normally.
 */
interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * ErrorBoundary contains a render error to its subtree: when a descendant throws,
 * React unmounts that subtree and this boundary renders the caller's fallback
 * instead of letting the throw propagate to the route (which would replace the
 * whole page). The fallback receives a `reset` that clears the error, so a
 * transient failure can be retried in place. React error boundaries must be class
 * components: there is no hook equivalent.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    return this.state.error ? this.props.fallback(this.reset) : this.props.children;
  }
}
