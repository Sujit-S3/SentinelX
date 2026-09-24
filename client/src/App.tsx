import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { Toaster } from './components/Toaster';
import { AuthProvider } from './lib/auth/AuthContext';
import { queryClient } from './lib/query/queryClient';
import { ThemeProvider } from './lib/theme/ThemeProvider';
import { router } from './routes/router';

function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
          <Toaster />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
