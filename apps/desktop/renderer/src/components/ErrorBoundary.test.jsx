import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

it('keeps the rest of the page when one part fails, and tries again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let broken = true;
  const Part = () => {
    if (broken) throw new Error('URI malformed');
    return <p>works</p>;
  };
  render(
    <>
      <p>the rest</p>
      <ErrorBoundary name="Inspector">
        <Part />
      </ErrorBoundary>
    </>,
  );
  expect(screen.getByText('the rest')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Inspector ran into a problem');
  broken = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText('works')).toBeInTheDocument();
});
