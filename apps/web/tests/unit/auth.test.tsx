import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthScreen } from '@/components/AuthScreen';

describe('AuthScreen component', () => {
  it('renders sign-in form and demo role buttons', () => {
    const onAuth = vi.fn();
    render(<AuthScreen onAuthenticated={onAuth} />);
    expect(screen.getByText('WorkSphere')).toBeInTheDocument();
    expect(screen.getByText('Org Owner (Acme)')).toBeInTheDocument();
    expect(screen.getByText('Auditor (Acme)')).toBeInTheDocument();
  });

  it('validates invalid registration input without calling API', () => {
    const onAuth = vi.fn();
    render(<AuthScreen onAuthenticated={onAuth} />);
    fireEvent.click(screen.getByText('New Tenant'));
    fireEvent.click(screen.getByText('Create Organization Workspace'));
    expect(screen.getByRole('alert')).toHaveTextContent('Organization name must be at least 2 characters');
    expect(onAuth).not.toHaveBeenCalled();
  });
});
