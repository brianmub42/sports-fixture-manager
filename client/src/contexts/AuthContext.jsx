import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authApi } from '../api.js';
import { useOrganization } from './OrganizationContext.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const { currentOrgSlug, setActiveOrgSlug } = useOrganization();
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem('token') || '');
  const [isLoading, setIsLoading] = useState(!!localStorage.getItem('token'));
  const skipNextMeFetchRef = useRef(false);

  const resetTenantQueries = () => {
    queryClient.removeQueries({
      predicate: (q) => q.queryKey[0] !== 'organizations'
    });
    queryClient.invalidateQueries({ queryKey: ['organizations'] });
    queryClient.invalidateQueries({ queryKey: ['my-tournaments'] });
  };

  useEffect(() => {
    if (token) {
      localStorage.setItem('token', token);
      if (skipNextMeFetchRef.current) {
        skipNextMeFetchRef.current = false;
        setIsLoading(false);
        return;
      }

      // Fetch user profile and ensure active workspace matches the user's workspace
      authApi.me()
        .then(res => {
          const resolvedUser = res.data.user;
          const resolvedOrg = res.data.organization || null;
          const resolvedSlug = resolvedOrg?.slug || resolvedUser?.organization_slug || '';

          if (res.data.token && res.data.token !== token) {
            skipNextMeFetchRef.current = true;
            localStorage.setItem('token', res.data.token);
            setToken(res.data.token);
          }

          if (
            resolvedSlug &&
            resolvedUser?.role !== 'superadmin' &&
            (!currentOrgSlug || (currentOrgSlug === 'demo-tournament' && resolvedSlug !== 'demo-tournament'))
          ) {
            setActiveOrgSlug(resolvedSlug, resolvedOrg);
            resetTenantQueries();
          }

          setUser(resolvedUser);
          setIsLoading(false);
        })
        .catch(() => {
          // Token expired or invalid
          setToken('');
          setUser(null);
          localStorage.removeItem('token');
          setIsLoading(false);
        });
    } else {
      localStorage.removeItem('token');
      setUser(null);
      setIsLoading(false);
    }
  }, [token]);

  const login = async (identifier, password) => {
    const cleanIdentifier = String(identifier || '').trim();
    const res = await authApi.login({
      email: cleanIdentifier,
      username: cleanIdentifier,
      password
    });

    const targetOrg = res.data.organization || null;
    const targetSlug = targetOrg?.slug || res.data.user?.organization_slug || '';

    // Synchronously update token and workspace slug BEFORE triggering state renders / queries
    localStorage.setItem('token', res.data.token);
    if (targetSlug) {
      setActiveOrgSlug(targetSlug, targetOrg);
    }
    resetTenantQueries();

    skipNextMeFetchRef.current = true;
    setUser(res.data.user);
    setToken(res.data.token);
    return res.data;
  };

  const register = async (name, email, password) => {
    const res = await authApi.register({ name, email, password });
    const targetOrg = res.data.organization || null;
    const targetSlug = targetOrg?.slug || res.data.user?.organization_slug || '';

    localStorage.setItem('token', res.data.token);
    if (targetSlug) {
      setActiveOrgSlug(targetSlug, targetOrg);
    }
    resetTenantQueries();

    skipNextMeFetchRef.current = true;
    setUser(res.data.user);
    setToken(res.data.token);
    return res.data;
  };

  const logout = () => {
    setToken('');
    setUser(null);
    localStorage.removeItem('token');
    resetTenantQueries();
  };

  const updateSession = (newToken, newUser, newOrgSlug, newOrgDetails = null) => {
    if (newOrgSlug) {
      setActiveOrgSlug(newOrgSlug, newOrgDetails);
    }
    if (newToken) {
      skipNextMeFetchRef.current = Boolean(newUser);
      localStorage.setItem('token', newToken);
      setToken(newToken);
    }
    if (newUser) {
      setUser(newUser);
    }
    resetTenantQueries();
  };

  const isSuperadmin = user?.role === 'superadmin';
  const isAdmin = user?.role === 'admin' || isSuperadmin;
  const isScorekeeper = user?.role === 'admin' || user?.role === 'scorekeeper' || isSuperadmin;
  const isMediaManager = user?.role === 'admin' || user?.role === 'media_manager' || isSuperadmin;
  const isAuthenticated = !!user;

  return (
    <AuthContext.Provider value={{
      user,
      token,
      isLoading,
      isAdmin,
      isSuperadmin,
      isScorekeeper,
      isMediaManager,
      isAuthenticated,
      login,
      register,
      logout,
      updateSession
    }}>
      {!isLoading && children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
