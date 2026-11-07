import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { standingsApi, analyticsApi, getResolvedOrgSlug } from '../api.js';

export function useStandings(sport, eventId, options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['standings', orgSlug, sport, eventId],
    queryFn: () => standingsApi.getBySport(sport, eventId).then(r => r.data),
    enabled: !!sport && options.enabled !== false,
    ...options
  });
}

export function useStandingsEvents(sport, options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['standings-events', orgSlug, sport],
    queryFn: () => standingsApi.getEvents(sport).then(r => r.data),
    enabled: !!sport && options.enabled !== false,
    ...options
  });
}

export function useLogStandings(options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['log', orgSlug],
    queryFn: () => standingsApi.getLog().then(r => r.data),
    ...options
  });
}

export function useAnalytics(sport) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['analytics', orgSlug, sport],
    queryFn: () => analyticsApi.getStats({ sport }).then(r => r.data),
  });
}
