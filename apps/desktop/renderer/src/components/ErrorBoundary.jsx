import { Component } from 'react';
import { Button } from '@/components/ui/button';

/** Keeps a part of the page that fails from taking the rest, and what is unsaved there, with it. */
export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.hidden) return null;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <h2 className="font-medium">{this.props.name} ran into a problem</h2>
        <p className="max-w-lg text-muted-foreground select-text">{error.message}</p>
        <Button onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    );
  }
}
