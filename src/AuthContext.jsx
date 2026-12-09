import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api('/auth/me');
      setUser(result.user);
    } catch (requestError) {
      if (requestError.status === 401) {
        setUser(null);
      } else {
        console.error('Unable to check session:', requestError);
        setError('Unable to connect to GO CERTIFY. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, setUser, loading, error, refresh, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
