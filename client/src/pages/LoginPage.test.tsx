import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api/errors';
import { LoginPage } from './LoginPage';

const mockLogin = vi.fn();
vi.mock('../lib/auth/useAuth', () => ({ useAuth: () => ({ login: mockLogin }) }));

function renderLoginPage() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<p>Dashboard content</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  it('rejects an obviously-empty submission client-side, never calling the API', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('on success, calls login with the entered credentials and navigates to /dashboard', async () => {
    mockLogin.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderLoginPage();

    await user.type(screen.getByLabelText('Email'), 'analyst@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct-horse-battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getByText('Dashboard content')).toBeInTheDocument());
    expect(mockLogin).toHaveBeenCalledWith({
      email: 'analyst@example.com',
      password: 'correct-horse-battery',
    });
  });

  it('on failure, shows the backend-provided generic message and stays on the login page', async () => {
    mockLogin.mockRejectedValue(
      new ApiError('Invalid email or password', { status: 401, code: 'AUTHENTICATION_ERROR' }),
    );
    const user = userEvent.setup();
    renderLoginPage();

    await user.type(screen.getByLabelText('Email'), 'analyst@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password-value');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.queryByText('Dashboard content')).not.toBeInTheDocument();
  });
});
