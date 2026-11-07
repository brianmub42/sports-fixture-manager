import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fixturesApi, scoresApi, teamsApi, settingsApi, organizationsApi, venuesApi, sportsApi, getResolvedOrgSlug } from '../api.js';

export function useOrganizations() {
  return useQuery({
    queryKey: ['organizations'],
    queryFn: () => organizationsApi.getAll().then(r => r.data),
  });
}

export function useCreateOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => organizationsApi.create(data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['organizations']);
    },
  });
}

export function useFixtures(filters = {}, options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['fixtures', orgSlug, filters],
    queryFn: () => fixturesApi.getAll(filters).then(r => r.data),
    ...options
  });
}

export function useTeamSchedule(code) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['schedule', orgSlug, code],
    queryFn: () => fixturesApi.getTeamSchedule(code).then(r => r.data),
    enabled: !!code,
  });
}

export const useDistrictSchedule = useTeamSchedule;

export function useUpdateScore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, is_correction, ...data }) => {
      if (is_correction) {
        return scoresApi.correct(id, data);
      }
      try {
        return await scoresApi.update(id, data);
      } catch (err) {
        if (err?.response?.status === 409) {
          return await scoresApi.correct(id, data);
        }
        throw err;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
      queryClient.invalidateQueries(['log']);
      queryClient.invalidateQueries(['analytics']);
    },
  });
}

export function useTeams(options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['teams', orgSlug],
    queryFn: () => teamsApi.getAll().then(r => r.data),
    ...options
  });
}

export function useCreateTeam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => teamsApi.create(data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['teams']);
      queryClient.invalidateQueries(['settings']);
    },
  });
}

export const useDistricts = useTeams;

export function useSettings(options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['settings', orgSlug],
    queryFn: () => settingsApi.get().then(r => r.data),
    ...options
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => settingsApi.update(data),
    onSuccess: () => {
      queryClient.invalidateQueries(['settings']);
    },
  });
}

export function useResetDatabase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (type) => settingsApi.reset(type),
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  });
}

export function useVenues(options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['venues', orgSlug],
    queryFn: () => venuesApi.getAll().then(r => r.data),
    ...options
  });
}

export function useCreateVenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => venuesApi.create(data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['venues']);
    },
  });
}

export function useDeleteVenue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => venuesApi.delete(id).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['venues']);
    },
  });
}

export function useSports(options = {}) {
  const orgSlug = getResolvedOrgSlug() || 'none';
  return useQuery({
    queryKey: ['sports', orgSlug],
    queryFn: () => sportsApi.getAll().then(r => r.data),
    ...options
  });
}

export function useCreateSport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => sportsApi.create(data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['sports']);
      queryClient.invalidateQueries(['settings']);
    },
  });
}

export function useDeleteSport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => sportsApi.delete(id).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['sports']);
      queryClient.invalidateQueries(['settings']);
    },
  });
}

export function useDeleteFixture() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => fixturesApi.delete(id).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
      queryClient.invalidateQueries(['log']);
      queryClient.invalidateQueries(['analytics']);
    },
  });
}

export function useCreateFixture() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data) => fixturesApi.create(data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
    },
  });
}

export function useUpdateFixture() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }) => fixturesApi.update(id, data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
    },
  });
}

export function useUpdateFixtureStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }) => scoresApi.updateStatus(id, status).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
    },
  });
}

export function useUpdateLiveScore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }) => scoresApi.updateLiveScore(id, data).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries(['fixtures']);
      queryClient.invalidateQueries(['standings']);
    },
  });
}
