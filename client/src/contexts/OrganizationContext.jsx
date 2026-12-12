import { createContext, useContext, useState, useEffect } from 'react';
import { useOrganizations, useCreateOrganization } from '../hooks/useFixtures.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { organizationsApi, authApi } from '../api.js';

const OrganizationContext = createContext(null);

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function OrganizationProvider({ children }) {
  const queryClient = useQueryClient();
  const [activeOrgOverride, setActiveOrgOverride] = useState(null);

  const [currentOrgSlug, setCurrentOrgSlug] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const urlSlug = params.get('workspace');
    if (urlSlug) {
      localStorage.setItem('organization_slug', urlSlug);
      return urlSlug;
    }

    const savedSlug = localStorage.getItem('organization_slug') || '';
    const storedToken = localStorage.getItem('token');
    if (storedToken) {
      const payload = decodeJwtPayload(storedToken);
      const tokenSlug = payload?.organization_slug || '';
      if (
        tokenSlug &&
        payload?.role !== 'superadmin' &&
        (!savedSlug || (savedSlug === 'demo-tournament' && tokenSlug !== 'demo-tournament'))
      ) {
        localStorage.setItem('organization_slug', tokenSlug);
        return tokenSlug;
      }
    }

    return savedSlug;
  });

  const { data: organizations, isLoading, refetch } = useOrganizations();
  const createOrgMutation = useCreateOrganization();

  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;

  // Query all tournaments belonging to this account / official
  const { data: myTournaments, refetch: refetchMyTournaments } = useQuery({
    queryKey: ['my-tournaments', token, currentOrgSlug],
    queryFn: async () => {
      const authToken = localStorage.getItem('token');
      if (!authToken) return [];
      try {
        const res = await organizationsApi.getMyTournaments();
        return res.data || [];
      } catch (err) {
        return [];
      }
    },
    enabled: !!token
  });

  const activeOrg =
    organizations?.find(o => o.slug === currentOrgSlug) ||
    (activeOrgOverride && activeOrgOverride.slug === currentOrgSlug ? activeOrgOverride : null) ||
    myTournaments?.find(o => o.slug === currentOrgSlug) ||
    null;

  useEffect(() => {
    if (currentOrgSlug) {
      localStorage.setItem('organization_slug', currentOrgSlug);
    } else {
      localStorage.removeItem('organization_slug');
    }
  }, [currentOrgSlug]);

  const selectOrg = (slug) => {
    localStorage.removeItem('token'); // Clear old tenant token to prevent cross-tenant permission conflicts
    localStorage.setItem('organization_slug', slug); // Synchronously save to prevent race condition
    setCurrentOrgSlug(slug);
    window.location.reload();
  };

  const clearOrg = () => {
    setActiveOrgOverride(null);
    setCurrentOrgSlug('');
    localStorage.removeItem('organization_slug');
    localStorage.removeItem('token'); // Clear token when switching back to workspace selection
    window.location.reload();
  };

  const setActiveOrgSlug = (slug, orgDetails = null) => {
    if (slug) {
      localStorage.setItem('organization_slug', slug);
      if (orgDetails && orgDetails.slug === slug) {
        setActiveOrgOverride(orgDetails);
      } else {
        setActiveOrgOverride(prev => (prev?.slug === slug ? prev : { slug, name: orgDetails?.name || slug }));
      }
    } else {
      localStorage.removeItem('organization_slug');
      setActiveOrgOverride(null);
    }
    setCurrentOrgSlug(slug || '');
    queryClient.invalidateQueries({ queryKey: ['organizations'] });
  };

  // Switch tournament without losing authentication
  const switchTournament = async (slug) => {
    try {
      const res = await authApi.switchTournament(slug);
      if (res.data?.token) {
        localStorage.setItem('token', res.data.token);
      }
      localStorage.setItem('organization_slug', slug);
      setCurrentOrgSlug(slug);
      window.location.reload();
    } catch (err) {
      console.warn('Switch tournament without token fallback:', err);
      selectOrg(slug);
    }
  };

  // Create next tournament under current account
  const createNextTournament = async (tournamentData) => {
    const res = await organizationsApi.createTournament(tournamentData);
    if (res.data?.token) {
      localStorage.setItem('token', res.data.token);
    }
    if (res.data?.organization?.slug) {
      localStorage.setItem('organization_slug', res.data.organization.slug);
      setCurrentOrgSlug(res.data.organization.slug);
    }
    window.location.reload();
    return res.data;
  };

  const createOrg = async (nameOrPayload, eventTitle, creatorEmail, adminName, password) => {
    let payload;
    if (typeof nameOrPayload === 'object' && nameOrPayload !== null) {
      payload = nameOrPayload;
    } else {
      payload = {
        name: nameOrPayload,
        event_title: eventTitle,
        creator_email: creatorEmail,
        admin_name: adminName,
        password: password
      };
    }

    const res = await createOrgMutation.mutateAsync(payload);

    // If workspace requires payment confirmation before login, do NOT store any session token or redirect
    if (res?.requires_payment) {
      return res;
    }

    const newOrg = res.organization || res;
    const token = res.token;

    if (token) {
      localStorage.setItem('token', token);
    }
    if (newOrg?.slug) {
      localStorage.setItem('organization_slug', newOrg.slug);
      setCurrentOrgSlug(newOrg.slug);
    }

    // Immediately enter dashboard as authenticated administrator (e.g. redeemed via prepaid Activation Code)
    window.location.href = `/?workspace=${newOrg.slug}`;
    return res;
  };

  return (
    <OrganizationContext.Provider value={{
      organizations,
      myTournaments: myTournaments || [],
      activeOrg,
      currentOrgSlug,
      isLoading,
      selectOrg,
      setActiveOrgSlug,
      clearOrg,
      createOrg,
      switchTournament,
      createNextTournament,
      refetchMyTournaments,
      refetch
    }}>
      {children}
    </OrganizationContext.Provider>
  );
}

export function useOrganization() {
  const context = useContext(OrganizationContext);
  if (!context) {
    throw new Error('useOrganization must be used within an OrganizationProvider');
  }
  return context;
}
