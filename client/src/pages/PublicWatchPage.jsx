import { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSocket } from '../contexts/SocketContext.jsx';
import { publicApi } from '../api.js';
import { useOrganization } from '../contexts/OrganizationContext.jsx';
import TeamPill from '../components/TeamPill.jsx';
import {
  Trophy, Calendar, Sparkles, Share2, Zap,
  Medal, Bell, BellRing, BellOff, X, BarChart2, Users,
  Play, Flame, Heart, Camera, Video, Check, Copy, ExternalLink, ArrowRight,
  ChevronDown, ChevronUp, ChevronLeft, ChevronRight
} from 'lucide-react';
import { usePushNotifications } from '../hooks/usePushNotifications.js';
import ThemePillToggle from '../components/ThemePillToggle.jsx';
import FeedMediaCarousel from '../components/FeedMediaCarousel.jsx';
import {
  cleanPlacementEventName,
  formatPlacementCell,
  isHeadToHeadMatchFixture,
  resolveSportScoringMode
} from '../utils/tournamentReports.js';
import {
  detectSportScoringSystem,
  hasRecordedMatchScore,
  formatTeamSideScore,
  formatMatchScoreSubline
} from '../utils/sportScoringUtils.js';

const Skeleton = ({ className = '' }) => (
  <div className={`animate-pulse bg-slate-200 dark:bg-slate-800 rounded-lg ${className}`} />
);

const RankBadge = ({ rank }) => {
  if (rank === 1) return (
    <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400 font-black text-xs border border-amber-300 dark:border-amber-700 shadow-sm">1</span>
  );
  if (rank === 2) return (
    <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 font-black text-xs border border-slate-300 dark:border-slate-600">2</span>
  );
  if (rank === 3) return (
    <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-400 font-black text-xs border border-orange-300 dark:border-orange-700">3</span>
  );
  return (
    <span className="inline-flex items-center justify-center w-7 h-7 rounded-full text-slate-500 font-bold text-xs">{rank}</span>
  );
};

const TEAM_PALETTE = ['#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
const CHEER_EMOJIS = ['🔥', '⚡', '📣', '🦁', '🦅', '🏆', '⭐', '💥'];
const MAX_SPIRIT_CHEERS = 5;

const getOrCreateDeviceId = () => {
  try {
    let id = localStorage.getItem('fg_device_id');
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('fg_device_id', id);
    }
    return id;
  } catch {
    return 'anonymous_device';
  }
};

export default function PublicWatchPage() {
  const { eventSlug: rawSlug } = useParams();
  const { activeOrg } = useOrganization();
  const eventSlug = rawSlug || activeOrg?.slug || 'demo-tournament';
  const navigate = useNavigate();
  const socket = useSocket();
  const queryClient = useQueryClient();

  const {
    isSupported,
    followedEntity,
    isLoading: pushLoading,
    feedbackMessage,
    followEntity,
    unfollowEntity,
    clearFeedback
  } = usePushNotifications(eventSlug);

  const [activeTab, setActiveTab] = useState('standings'); // 'standings' | 'fixtures' | 'feed'
  const [standingsSport, setStandingsSport] = useState('championship'); // 'championship' or sport.name
  const [selectedSport, setSelectedSport] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('all');
  const [fixtureFilter, setFixtureFilter] = useState('All');
  const [selectedTeamFilter, setSelectedTeamFilter] = useState('All');
  const [isStoriesDrawerOpen, setIsStoriesDrawerOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Interactive Story Reel Modal State
  const [activeStory, setActiveStory] = useState(null);
  const [storyProgress, setStoryProgress] = useState(0);

  // Social Sharing Dialog State
  const [shareDialog, setShareDialog] = useState(null);

  // Local optimistic reactions tracker: { [postId]: { [type]: count, userReacted: bool } }
  const [localReactions, setLocalReactions] = useState({});
  const [isStandingsCollapsed, setIsStandingsCollapsed] = useState(false);
  const [isSpiritCollapsed, setIsSpiritCollapsed] = useState(false);
  const [localCheers, setLocalCheers] = useState({});
  const [poppingHouse, setPoppingHouse] = useState(null);
  const [cheersUsed, setCheersUsed] = useState(() => {
    try {
      return parseInt(localStorage.getItem(`spirit_cheers_used_${eventSlug}`) || '0', 10) || 0;
    } catch {
      return 0;
    }
  });
  const [cheerLimitNotice, setCheerLimitNotice] = useState(false);
  const cheersRemaining = Math.max(MAX_SPIRIT_CHEERS - cheersUsed, 0);

  // Swipeable Fan & Sponsor Deck State
  const deckRef = useRef(null);
  const [activeDeckIdx, setActiveDeckIdx] = useState(0);
  const [claimedVouchers, setClaimedVouchers] = useState(() => {
    try {
      const raw = localStorage.getItem(`claimed_vouchers_${eventSlug}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const trackedImpressionsRef = useRef(new Set());

  // 1. Event Info Query (Zero staleTime & refetch on focus so mobile devices always see current event)
  const { data: eventInfo, isLoading: loadingInfo, error: infoError } = useQuery({
    queryKey: ['public-event', eventSlug],
    queryFn: () => publicApi.getEventInfo(eventSlug).then(r => r.data),
    enabled: !!eventSlug,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  // 2. Spectator FanZone Feed Query (Photos, Videos, Stories)
  const { data: feedData, isLoading: loadingFeed } = useQuery({
    queryKey: ['public-feed', eventSlug],
    queryFn: () => publicApi.getFeed(eventSlug).then(r => r.data),
    enabled: !!eventSlug,
    refetchInterval: 20000,
  });

  // 3. Standings Query
  const isChampionship = standingsSport === 'championship';
  const { data: standings, isLoading: loadingStandings } = useQuery({
    queryKey: ['public-standings', eventSlug, standingsSport, selectedEventId],
    queryFn: () => publicApi.getStandings(eventSlug, { sport: standingsSport, eventId: selectedEventId }).then(r => r.data),
    enabled: !!eventSlug,
  });

  // 4. Fixtures Query
  const { data: fixtures, isLoading: loadingFixtures } = useQuery({
    queryKey: ['public-fixtures', eventSlug, fixtureFilter],
    queryFn: () => publicApi.getFixtures(eventSlug, fixtureFilter === 'All' ? {} : { sport: fixtureFilter }).then(r => r.data),
    enabled: !!eventSlug,
  });

  // 5. All Fixtures for the Top Horizontal Live Ticker
  const { data: tickerFixtures } = useQuery({
    queryKey: ['public-ticker-fixtures', eventSlug],
    queryFn: () => publicApi.getFixtures(eventSlug, {}).then(r => r.data),
    enabled: !!eventSlug,
    refetchInterval: 15000,
  });

  // 6. Latest Result Spotlight Query
  const { data: latestResult } = useQuery({
    queryKey: ['public-latest-result', eventSlug],
    queryFn: () => publicApi.getLatestResult(eventSlug).then(r => r.data?.latestResult),
    enabled: !!eventSlug,
    refetchInterval: 30000,
  });

  // 7. Spirit Cheers Query
  const { data: spiritData } = useQuery({
    queryKey: ['public-spirit-cheers', eventSlug],
    queryFn: () => publicApi.getSpiritCheers(eventSlug).then(r => r.data).catch(() => ({ cheers: {}, totalCheers: 0 })),
    enabled: !!eventSlug,
    refetchInterval: 15000,
  });

  // 8. Sponsors Query (For Swipeable Fan & Sponsor Deck)
  const { data: sponsorsData } = useQuery({
    queryKey: ['public-sponsors', eventSlug],
    queryFn: () => publicApi.getSponsors(eventSlug).then(r => r.data).catch(() => ({ sponsors: [] })),
    enabled: !!eventSlug,
    refetchInterval: 60000,
  });

  const sportsList = eventInfo?.sports || [];
  useEffect(() => {
    if (sportsList.length > 0 && !selectedSport) setSelectedSport(sportsList[0].name);
  }, [sportsList, selectedSport]);

  // Story Timer Effect with Multi-Story Auto-Advancing
  useEffect(() => {
    if (!activeStory) return;
    setStoryProgress(0);
    const interval = 50; // ms
    const duration = 6000; // 6s per story
    const step = (interval / duration) * 100;

    const timer = setInterval(() => {
      setStoryProgress(prev => {
        if (prev >= 100) {
          clearInterval(timer);
          // Advance to next story if available, or close
          const currentStories = (feedData?.stories && feedData.stories.length > 0) ? feedData.stories : [];
          const currIdx = currentStories.findIndex(st => st.id === activeStory.id);
          if (currIdx >= 0 && currIdx < currentStories.length - 1) {
            setActiveStory(currentStories[currIdx + 1]);
            return 0;
          } else {
            setActiveStory(null);
            return 100;
          }
        }
        return prev + step;
      });
    }, interval);

    return () => clearInterval(timer);
  }, [activeStory, feedData]);

  // WebSocket Live Real-Time Events
  useEffect(() => {
    if (!socket || !eventSlug) return;
    socket.emit('join-tenant', eventSlug);
    socket.emit('join-event', { tenantSlug: eventSlug, eventId: 'all' });

    const onScore = () => {
      queryClient.invalidateQueries({ queryKey: ['public-standings', eventSlug] });
      queryClient.invalidateQueries({ queryKey: ['public-fixtures', eventSlug] });
      queryClient.invalidateQueries({ queryKey: ['public-ticker-fixtures', eventSlug] });
      queryClient.invalidateQueries({ queryKey: ['public-latest-result', eventSlug] });
    };

    const onFeedUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ['public-feed', eventSlug] });
    };

    const onReactionUpdate = ({ postId, reactions }) => {
      queryClient.setQueryData(['public-feed', eventSlug], (oldData) => {
        if (!oldData) return oldData;
        return {
          ...oldData,
          feed: (oldData.feed || []).map(p => p.id === postId ? { ...p, reactions } : p),
          stories: (oldData.stories || []).map(s => s.id === postId ? { ...s, reactions } : s)
        };
      });
    };

    const onPublished = (payload) => {
      queryClient.setQueryData(['public-latest-result', eventSlug], payload);
      queryClient.invalidateQueries({ queryKey: ['public-standings', eventSlug] });
      queryClient.invalidateQueries({ queryKey: ['public-fixtures', eventSlug] });
      queryClient.invalidateQueries({ queryKey: ['public-ticker-fixtures', eventSlug] });
    };

    const onSpiritUpdate = (payload) => {
      if (!payload || !payload.teamIdentifier) return;
      queryClient.setQueryData(['public-spirit-cheers', eventSlug], (old) => {
        const prevCheers = old?.cheers || {};
        return {
          ...old,
          cheers: {
            ...prevCheers,
            [payload.teamIdentifier]: payload.cheerCount
          },
          totalCheers: payload.totalCheers
        };
      });
    };

    socket.on('score-updated', onScore);
    socket.on('spectator-feed-updated', onFeedUpdate);
    socket.on('spectator-reaction-updated', onReactionUpdate);
    socket.on('eventResultsPublished', onPublished);
    socket.on('spirit-cheer-updated', onSpiritUpdate);

    return () => {
      socket.off('score-updated', onScore);
      socket.off('spectator-feed-updated', onFeedUpdate);
      socket.off('spectator-reaction-updated', onReactionUpdate);
      socket.off('eventResultsPublished', onPublished);
      socket.off('spirit-cheer-updated', onSpiritUpdate);
    };
  }, [socket, eventSlug, queryClient]);

  // Handle Emoji Reaction with Optimistic UI Update
  const handleReact = async (post, type) => {
    const key = `${post.id}-${type}`;
    if (localReactions[key]) return; // prevent duplicate clicks

    // Optimistic state
    setLocalReactions(prev => ({ ...prev, [key]: true }));

    try {
      await publicApi.reactFeed(eventSlug, post.id, type);
    } catch (err) {
      console.error('Failed to react:', err);
    }
  };

  // Handle Spirit Cup Cheer with Per-Fan Limit, Optimistic Bounce & API Broadcast
  const handleCheer = async (team) => {
    if (!team) return;
    if (cheersUsed >= MAX_SPIRIT_CHEERS) {
      setCheerLimitNotice(true);
      return;
    }

    const identifier = String(team.code || team.id || team.name);
    const teamName = team.name || team.code || 'Team';

    const nextUsed = cheersUsed + 1;
    setCheersUsed(nextUsed);
    try {
      localStorage.setItem(`spirit_cheers_used_${eventSlug}`, String(nextUsed));
    } catch {}
    if (nextUsed >= MAX_SPIRIT_CHEERS) {
      setCheerLimitNotice(true);
    }

    setPoppingHouse(identifier);
    setTimeout(() => setPoppingHouse(null), 300);

    setLocalCheers(prev => ({
      ...prev,
      [identifier]: (prev[identifier] || 0) + 1
    }));

    try {
      await publicApi.cheerSpirit(eventSlug, {
        teamIdentifier: identifier,
        teamName,
        deviceId: getOrCreateDeviceId()
      });
    } catch (err) {
      if (err?.response?.status === 429) {
        setCheersUsed(MAX_SPIRIT_CHEERS);
        setCheerLimitNotice(true);
        try {
          localStorage.setItem(`spirit_cheers_used_${eventSlug}`, String(MAX_SPIRIT_CHEERS));
        } catch {}
      }
    }
  };

  // Open Social Share Sheet
  const handleOpenShare = async (title, url) => {
    const shareUrl = url || window.location.href;
    const shareTitle = title || eventInfo?.name || 'Live Tournament Update';

    if (navigator.share) {
      try {
        await navigator.share({
          title: shareTitle,
          text: `🏆 Check out "${shareTitle}" live on FixtureGrid!\n${shareUrl}`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return; // User cancelled
      }
    }

    setShareDialog({
      title: shareTitle,
      url: shareUrl,
    });
  };

  const handleShareToWhatsApp = () => {
    if (!shareDialog) return;
    const text = encodeURIComponent(`🏆 Check out "${shareDialog.title}" live on FixtureGrid!\n${shareDialog.url}`);
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
    setShareDialog(null);
  };

  const handleCopyLink = () => {
    if (!shareDialog) return;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(shareDialog.url).then(() => {
        setCopied(true);
        setTimeout(() => { setCopied(false); setShareDialog(null); }, 1500);
      }).catch(() => {
        fallbackCopy(shareDialog.url);
      });
    } else {
      fallbackCopy(shareDialog.url);
    }
  };

  const fallbackCopy = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      setCopied(true);
      setTimeout(() => { setCopied(false); setShareDialog(null); }, 1500);
    } catch (e) {
      setShareDialog(null);
    }
    document.body.removeChild(ta);
  };

  // Safe Fallback Stories if none posted yet
  const storiesList = (feedData?.stories && feedData.stories.length > 0) ? feedData.stories : [
    {
      id: 'default-1',
      story_title: 'Match Day 🔥',
      media_type: 'image',
      caption: 'Welcome to the tournament! Official fixtures & live moments updated in real-time.',
      media_url: 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&q=80',
      author_name: 'Media Desk'
    },
    {
      id: 'default-2',
      story_title: 'Championship 🏆',
      media_type: 'image',
      caption: 'House rivalry heats up on the track and courts! Who will take the Aggregate Shield?',
      media_url: 'https://images.unsplash.com/photo-1517649763962-0c623266ddc0?w=800&q=80',
      author_name: 'Official Broadcast'
    }
  ];

  // Horizontal Ticker: prioritize live, then completed, then upcoming
  const allTickerItems = Array.isArray(tickerFixtures) ? tickerFixtures : [];
  const liveItems = allTickerItems.filter(f => f?.status === 'live' || f?.status === 'in_progress');
  const completedItems = allTickerItems.filter(f => f?.status === 'completed');
  const upcomingItems = allTickerItems.filter(f => f?.status === 'upcoming');
  const tickerCards = [...liveItems, ...completedItems.slice(0, 3), ...upcomingItems.slice(0, 3)].slice(0, 8);

  const safeStandings = Array.isArray(standings) ? standings : [];
  const top3 = safeStandings.slice(0, 3);
  const safeSportsList = Array.isArray(sportsList) ? sportsList : [];
  const allSportsPlacement =
    safeSportsList.length > 0 && safeSportsList.every((s) => resolveSportScoringMode(s) === 'placement');
  const scheduleTabLabel = allSportsPlacement ? 'Events' : 'Matches';

  // Available Teams for Header Quick Filter & Spirit Cup (Hooks must always run unconditionally)
  const availableTeams = useMemo(() => {
    if (Array.isArray(eventInfo?.teams) && eventInfo.teams.length > 0) {
      return eventInfo.teams.filter(Boolean).map((t, idx) => ({
        ...t,
        id: t.id || t.code,
        name: t.name,
        code: t.code || t.name,
        color: t.color || TEAM_PALETTE[idx % TEAM_PALETTE.length]
      }));
    }
    if (safeStandings.length > 0) {
      return safeStandings.filter(Boolean).map((s, idx) => ({
        id: s.id || s.code,
        name: s.name,
        code: s.code || s.name,
        color: s.color || TEAM_PALETTE[idx % TEAM_PALETTE.length]
      }));
    }
    return [];
  }, [eventInfo, safeStandings]);

  // Total crowd cheers calculation (Hooks must always run unconditionally)
  const totalCrowdCheers = useMemo(() => {
    const base = spiritData?.totalCheers || 0;
    const addedLocal = Object.values(localCheers).reduce((sum, n) => sum + n, 0);
    return Math.max(base + addedLocal, 0);
  }, [spiritData, localCheers]);

  // Compute Grandstand Decibel percentages and rankings (Hooks must always run unconditionally)
  const cheerRankings = useMemo(() => {
    if (!availableTeams.length) return [];
    return availableTeams.map((team, idx) => {
      const identifier = String(team.code || team.id || team.name);
      const serverCount = spiritData?.cheers?.[identifier] || 0;
      const optimisticCount = localCheers[identifier] || 0;
      const count = serverCount + optimisticCount;
      const color = team.color || TEAM_PALETTE[idx % TEAM_PALETTE.length];
      const emoji = CHEER_EMOJIS[idx % CHEER_EMOJIS.length];
      return {
        ...team,
        count,
        color,
        emoji,
        pct: totalCrowdCheers > 0 ? Math.round((count / totalCrowdCheers) * 100) : 0
      };
    }).sort((a, b) => b.count - a.count);
  }, [availableTeams, spiritData, localCheers, totalCrowdCheers]);

  const getTeamCheerCount = (team) => {
    const identifier = String(team.code || team.id || team.name);
    const serverCount = spiritData?.cheers?.[identifier] || 0;
    const optimisticCount = localCheers[identifier] || 0;
    return serverCount + optimisticCount;
  };

  // Latest Result / Leading Pulse text (Hooks must always run unconditionally)
  const latestPulseText = useMemo(() => {
    if (latestResult) {
      const topPodium = (Array.isArray(latestResult.results) ? latestResult.results[0] : null) || latestResult.podium_results?.[0];
      const winner = topPodium?.athleteName || topPodium?.athlete_name || topPodium?.teamName || topPodium?.team_name || latestResult.team_a_name || 'Event';
      const mark = topPodium?.distanceFormatted || topPodium?.timeFormatted || topPodium?.time_or_distance ? ` (${topPodium.distanceFormatted || topPodium.timeFormatted || topPodium.time_or_distance})` : '';
      return `${latestResult.eventName || latestResult.event_name || 'Event'}: 🥇 ${winner}${mark}`;
    }
    const safeFx = Array.isArray(fixtures) ? fixtures : [];
    const completedPlacement = safeFx.find(f => f?.status === 'completed' && Array.isArray(f.podium_results) && f.podium_results.length > 0);
    if (completedPlacement) {
      const top = completedPlacement.podium_results[0];
      const winner = top?.athlete_name || top?.team_name || top?.team_code || 'Winner';
      const mark = top?.time_or_distance ? ` (${top.time_or_distance})` : '';
      return `${completedPlacement.event_name || completedPlacement.team_a_name || 'Event'}: 🥇 ${winner}${mark}`;
    }
    const completedMatch = safeFx.find(f => f?.status === 'completed' && hasRecordedMatchScore(f));
    if (completedMatch) {
      return `${completedMatch.sport_name || 'Match'}: ${completedMatch.team_a_name} ${completedMatch.score_a} - ${completedMatch.score_b} ${completedMatch.team_b_name}`;
    }
    return `${eventInfo?.name || 'Tournament'} is Live · Real-time updates`;
  }, [latestResult, fixtures, eventInfo]);

  // Team-Filtered Fixtures List (Hooks must always run unconditionally)
  const filteredFixturesList = useMemo(() => {
    if (!Array.isArray(fixtures)) return [];
    if (selectedTeamFilter === 'All') return fixtures;
    const q = selectedTeamFilter.toLowerCase();
    return fixtures.filter(f => {
      if (!f) return false;
      const aMatch = (f.team_a_name || '').toLowerCase().includes(q) || (f.team_a_code || '').toLowerCase().includes(q);
      const bMatch = (f.team_b_name || '').toLowerCase().includes(q) || (f.team_b_code || '').toLowerCase().includes(q);
      const podiumMatch = Array.isArray(f.podium_results) && f.podium_results.some(p =>
        (p?.team_name || '').toLowerCase().includes(q) || (p?.team_code || '').toLowerCase().includes(q) || (p?.athlete_name || '').toLowerCase().includes(q)
      );
      return aMatch || bMatch || podiumMatch;
    });
  }, [fixtures, selectedTeamFilter]);

  // Sponsors & Swipeable Deck Calculations (Hooks must always run unconditionally)
  const sponsorsList = useMemo(() => {
    return Array.isArray(sponsorsData?.sponsors) ? sponsorsData.sponsors.filter(Boolean) : [];
  }, [sponsorsData]);

  const titleSponsor = useMemo(() => {
    return sponsorsList.find(s => s.sponsor_tier === 'title') || sponsorsList[0] || null;
  }, [sponsorsList]);

  const voucherSponsor = useMemo(() => {
    return sponsorsList.find(s => s.voucher_title && s.voucher_title.trim() !== '') || null;
  }, [sponsorsList]);

  const nextMarqueeFixture = useMemo(() => {
    const pool = Array.isArray(tickerFixtures) && tickerFixtures.length > 0 ? tickerFixtures : (Array.isArray(fixtures) ? fixtures : []);
    return pool.find(f => f && (f.status === 'live' || f.status === 'in_progress'))
      || pool.find(f => f && f.status === 'upcoming')
      || null;
  }, [tickerFixtures, fixtures]);

  const deckCards = useMemo(() => {
    const cards = ['spirit'];
    if (voucherSponsor) cards.push('voucher');
    if (nextMarqueeFixture) cards.push('marquee');
    if (sponsorsList.length > 0) cards.push('partners');
    return cards;
  }, [voucherSponsor, nextMarqueeFixture, sponsorsList]);

  // Track sponsor impressions once per sponsor per session
  useEffect(() => {
    if (!eventSlug || sponsorsList.length === 0) return;
    sponsorsList.forEach(sp => {
      if (sp?.id && !trackedImpressionsRef.current.has(sp.id)) {
        trackedImpressionsRef.current.add(sp.id);
        publicApi.trackSponsor(eventSlug, sp.id, 'impression').catch(() => {});
      }
    });
  }, [eventSlug, sponsorsList]);

  const scrollDeckBy = (dir) => {
    if (!deckRef.current) return;
    const cardEl = deckRef.current.firstElementChild;
    const step = cardEl ? cardEl.offsetWidth + 12 : 300;
    deckRef.current.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const scrollToDeckCard = (idx) => {
    if (!deckRef.current) return;
    const cardEl = deckRef.current.firstElementChild;
    const step = cardEl ? cardEl.offsetWidth + 12 : 300;
    deckRef.current.scrollTo({ left: idx * step, behavior: 'smooth' });
    setActiveDeckIdx(idx);
  };

  const handleDeckScroll = () => {
    if (!deckRef.current) return;
    const cardEl = deckRef.current.firstElementChild;
    const step = cardEl ? cardEl.offsetWidth + 12 : 300;
    const idx = Math.round(deckRef.current.scrollLeft / step);
    if (idx !== activeDeckIdx && idx >= 0 && idx < deckCards.length) {
      setActiveDeckIdx(idx);
    }
  };

  const handleClaimVoucher = async (sponsor) => {
    if (!sponsor?.id || claimedVouchers[sponsor.id]) return;
    const updated = { ...claimedVouchers, [sponsor.id]: true };
    setClaimedVouchers(updated);
    try {
      localStorage.setItem(`claimed_vouchers_${eventSlug}`, JSON.stringify(updated));
    } catch {}
    try {
      await publicApi.trackSponsor(eventSlug, sponsor.id, 'claim');
    } catch {}
  };

  const handleSponsorClick = (sponsor) => {
    if (!sponsor?.id) return;
    publicApi.trackSponsor(eventSlug, sponsor.id, 'click').catch(() => {});
    if (sponsor.website_url) {
      window.open(sponsor.website_url.startsWith('http') ? sponsor.website_url : `https://${sponsor.website_url}`, '_blank', 'noopener,noreferrer');
    }
  };

  if (loadingInfo) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col p-4 space-y-4 max-w-2xl mx-auto pt-8 transition-colors">
        <Skeleton className="h-12 w-full bg-slate-200 dark:bg-slate-800" />
        <Skeleton className="h-20 w-full bg-slate-200 dark:bg-slate-800" />
        <Skeleton className="h-48 w-full bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  if (infoError || !eventInfo) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50 dark:bg-slate-950 p-6 text-center text-slate-900 dark:text-white transition-colors">
        <div className="w-16 h-16 bg-rose-500/20 text-rose-500 dark:text-rose-400 rounded-full flex items-center justify-center mb-4">
          <Trophy size={32} />
        </div>
        <h2 className="text-xl font-bold mb-2">Event Not Found</h2>
        <div className="flex flex-col sm:flex-row gap-3">
          <button onClick={() => navigate('/watch/demo-tournament')} className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm rounded-xl transition-all cursor-pointer shadow-lg shadow-rose-600/30">
            Open Demo Tournament FanZone
          </button>
          <button onClick={() => navigate('/')} className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-semibold text-sm rounded-xl transition-all cursor-pointer">
            Go to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans pb-24 selection:bg-blue-500 selection:text-white transition-colors duration-200">

      {/* 1. SLIM STICKY HEADER (44px) WITH QUICK TEAM FILTER */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80 px-3.5 py-2 transition-colors">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full tracking-wider shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" /> LIVE
            </span>
            <div className="min-w-0">
              <h1 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate leading-tight">{eventInfo?.name || 'Tournament Live'}</h1>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{eventInfo?.school_name || ''}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Quick Team / House Filter Dropdown */}
            {availableTeams.length > 0 && (
              <select
                value={selectedTeamFilter}
                onChange={(e) => setSelectedTeamFilter(e.target.value)}
                className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-bold rounded-xl px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer max-w-[110px] truncate"
              >
                <option value="All">All Teams</option>
                {availableTeams.map(t => (
                  <option key={t?.code || t?.id} value={t?.code || t?.name}>
                    {t?.name || t?.code}
                  </option>
                ))}
              </select>
            )}

            {/* Pill Toggle for switching between Light and Dark mode */}
            <ThemePillToggle />

            <button
              onClick={() => handleOpenShare(eventInfo?.name || 'Tournament Live', window.location.href)}
              className="p-1.5 sm:px-2.5 sm:py-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-all cursor-pointer shadow-xs"
              title="Share Tournament"
            >
              <Share2 size={13} />
            </button>
          </div>
        </div>
      </header>

      {/* 2. COLLAPSIBLE LIVE PULSE STRIP & STORY DRAWER (28px) */}
      <section className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/80 px-3.5 py-1.5 transition-colors">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 truncate">
            <span className="bg-amber-400 text-slate-950 text-[9px] font-black px-1.5 py-0.5 rounded uppercase shrink-0">⚡ Latest</span>
            <span className="text-slate-800 dark:text-slate-200 font-semibold truncate">
              {latestPulseText}
            </span>
          </div>
          {storiesList.length > 0 && (
            <button
              onClick={() => setIsStoriesDrawerOpen(prev => !prev)}
              className="text-blue-600 dark:text-blue-400 font-bold hover:underline shrink-0 flex items-center gap-1 text-[10px] cursor-pointer ml-2"
            >
              <span>Stories ({storiesList.length})</span>
              <span>{isStoriesDrawerOpen ? '▲' : '▼'}</span>
            </button>
          )}
        </div>

        {/* Expandable Story Highlight Bubbles Drawer */}
        {isStoriesDrawerOpen && storiesList.length > 0 && (
          <div className="max-w-2xl mx-auto pt-2.5 pb-1 border-t border-slate-200/80 dark:border-slate-800/80 mt-1.5 animate-in slide-in-from-top duration-150">
            <div className="flex items-center gap-3 overflow-x-auto scrollbar-none py-1">
              {storiesList.map((story, idx) => {
                if (!story) return null;
                return (
                  <button
                    key={story.id || idx}
                    onClick={() => setActiveStory(story)}
                    className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer focus:outline-none"
                  >
                    <div className={`w-12 h-12 rounded-full p-0.5 bg-gradient-to-tr from-amber-400 via-rose-500 to-blue-500 group-hover:scale-105 transition-transform relative ${story.media_type === 'video' ? 'ring-2 ring-blue-500/50' : ''}`}>
                      <img
                        src={story.thumbnail_url || story.media_url}
                        alt={story.story_title || 'Story'}
                        className="w-full h-full object-cover rounded-full border-2 border-white dark:border-slate-900 bg-slate-200 dark:bg-slate-800"
                        onError={(e) => { e.target.src = 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=100&q=80'; }}
                      />
                      {story.media_type === 'video' && (
                        <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-blue-600 border border-white dark:border-slate-900 rounded-full flex items-center justify-center text-[7px] text-white">
                          ▶
                        </span>
                      )}
                    </div>
                    <span className="text-[9px] font-bold text-slate-700 dark:text-slate-300 max-w-[56px] truncate text-center">
                      {String(story.story_title || story.caption || 'Moment').slice(0, 10)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 3. MAIN CONTENT CONTAINER */}
      <main className="max-w-2xl mx-auto px-3.5 pt-3 space-y-3.5 pb-20">

        {/* ============================================================ */}
        {/* TAB 1: FANZONE & MULTIMEDIA FEED */}
        {/* ============================================================ */}
        {activeTab === 'feed' && (
          <div className="space-y-4">
            {loadingFeed ? (
              <div className="space-y-3">
                <Skeleton className="h-44 w-full bg-slate-200 dark:bg-slate-900" />
                <Skeleton className="h-44 w-full bg-slate-200 dark:bg-slate-900" />
              </div>
            ) : (!Array.isArray(feedData?.feed) || feedData.feed.length === 0) ? (
              <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-slate-500 dark:text-slate-400 shadow-xs">
                <Camera size={36} className="mx-auto mb-3 opacity-30 text-blue-500" />
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-1">FanZone Feed is Live</h3>
                <p className="text-xs max-w-sm mx-auto text-slate-500 dark:text-slate-400">
                  Media managers and scorekeepers will publish match action photos and short video clips here throughout the tournament.
                </p>
              </div>
            ) : (
              feedData.feed.map((post) => {
                if (!post) return null;
                const reactions = post.reactions || { fire: 0, clap: 0, cheer: 0, trophy: 0 };
                const isVideo = post.media_type === 'video' || post.media_type === 'highlight_clip';
                const hasReactedFire = localReactions[`${post.id}-fire`];
                const hasReactedClap = localReactions[`${post.id}-clap`];
                const hasReactedTrophy = localReactions[`${post.id}-trophy`];

                return (
                  <article key={post.id} className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-md transition-all">
                    {/* Post Header */}
                    <div className="p-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-blue-600/20 border border-blue-500/30 text-blue-600 dark:text-blue-400 font-black text-xs flex items-center justify-center shrink-0">
                          {post.author_name?.slice(0, 2).toUpperCase() || 'MD'}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{post.author_name || 'Official Media Desk'}</p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {post.sport_name ? `${post.sport_name} · ` : ''}
                            {new Date(post.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>

                      {post.is_story_highlight && (
                        <span className="bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                          ⭐ Highlight
                        </span>
                      )}
                    </div>

                    {/* Post Caption */}
                    {post.caption && (
                      <p className="px-3.5 pb-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed font-normal">
                        {post.caption}
                      </p>
                    )}

                    {/* Media Body (Photo Carousel or Short Video) */}
                    <div className="relative bg-black flex items-center justify-center max-h-[380px] overflow-hidden">
                      {isVideo ? (
                        <div className="relative w-full aspect-video flex items-center justify-center group">
                          <video
                            src={post.media_url}
                            controls
                            playsInline
                            className="w-full h-full object-cover"
                            poster={post.thumbnail_url}
                          />
                          {post.duration_seconds > 0 && (
                            <span className="absolute bottom-2 right-2 bg-black/70 backdrop-blur-sm text-white font-mono text-[10px] px-2 py-0.5 rounded font-bold">
                              0:{post.duration_seconds < 10 ? `0${post.duration_seconds}` : post.duration_seconds}
                            </span>
                          )}
                        </div>
                      ) : (
                        <FeedMediaCarousel
                          images={(() => {
                            if (Array.isArray(post.media_urls) && post.media_urls.length > 0) return post.media_urls;
                            if (typeof post.media_urls === 'string') {
                              try {
                                const parsed = JSON.parse(post.media_urls);
                                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
                              } catch { }
                            }
                            return post.media_url ? [post.media_url] : [];
                          })()}
                          alt={post.caption || 'FanZone moment'}
                          onImageClick={(imgUrl) => setActiveStory({ ...post, media_url: imgUrl })}
                        />
                      )}
                    </div>

                    {/* Action Bar: Reactions & Share Button */}
                    <div className="p-3 flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/40">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleReact(post, 'fire')}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${hasReactedFire
                            ? 'bg-amber-500/20 border-amber-500 text-amber-600 dark:text-amber-300 scale-105'
                            : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                        >
                          <span>🔥</span>
                          <span>{(reactions.fire || 0) + (hasReactedFire ? 1 : 0)}</span>
                        </button>

                        <button
                          onClick={() => handleReact(post, 'clap')}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${hasReactedClap
                            ? 'bg-blue-500/20 border-blue-500 text-blue-600 dark:text-blue-300 scale-105'
                            : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                        >
                          <span>👏</span>
                          <span>{(reactions.clap || 0) + (hasReactedClap ? 1 : 0)}</span>
                        </button>

                        <button
                          onClick={() => handleReact(post, 'trophy')}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${hasReactedTrophy
                            ? 'bg-amber-500/20 border-amber-500 text-amber-600 dark:text-amber-300 scale-105'
                            : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                            }`}
                        >
                          <span>🏆</span>
                          <span>{(reactions.trophy || 0) + (hasReactedTrophy ? 1 : 0)}</span>
                        </button>
                      </div>

                      <button
                        onClick={() => handleOpenShare(post.caption || 'Tournament Highlight', window.location.href)}
                        className="flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-500 text-white transition-all cursor-pointer shadow-sm"
                      >
                        <Share2 size={12} />
                        <span>Share</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 2: COMPACT STANDINGS (Zero Endless Scroll + Sport Filter) */}
        {/* ============================================================ */}
        {activeTab === 'standings' && (() => {
          const selectedPublicSport = safeSportsList.find(s => s?.name === standingsSport);
          const isPlacement = standingsSport === 'championship'
            ? (allSportsPlacement || (safeStandings.some(t => ((t?.gold || 0) + (t?.silver || 0) + (t?.bronze || 0)) > 0)))
            : resolveSportScoringMode(selectedPublicSport || { name: standingsSport }, safeStandings) === 'placement';
          const publicSportSystem = standingsSport === 'championship'
            ? (isPlacement ? 'placement' : 'standard_points')
            : (isPlacement ? 'placement' : detectSportScoringSystem(standingsSport, selectedPublicSport));
          const currentSportTitle = standingsSport === 'championship' ? 'Aggregate Shield Standings' : `${standingsSport} ${isPlacement ? 'Medal Standings' : 'Standings'}`;

          return (
            <div className="space-y-3.5">
              {/* Sport-by-Sport Quick Filter Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-1">
                <button
                  onClick={() => setStandingsSport('championship')}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1.5 ${standingsSport === 'championship'
                    ? 'bg-amber-500 text-slate-950 font-black shadow-sm'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  <Trophy size={11} className={standingsSport === 'championship' ? 'text-slate-950' : 'text-amber-500'} />
                  <span>Overall Shield</span>
                </button>
                {safeSportsList.map(s => (
                  <button
                    key={s?.id || s?.name}
                    onClick={() => setStandingsSport(s?.name)}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1.5 ${standingsSport === s?.name
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                  >
                    <span>{s?.name}</span>
                  </button>
                ))}
              </div>

              {/* Tournament Leader Banner Card */}
              {top3.length > 0 && top3[0] && (
                <div className="bg-gradient-to-r from-amber-500/10 via-slate-50 to-blue-500/10 dark:via-slate-900 border border-amber-500/30 rounded-2xl p-3 flex items-center justify-between shadow-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">🏆</span>
                    <div>
                      <div className="text-[9px] font-black uppercase text-amber-600 dark:text-amber-400 tracking-wider">Tournament Leader</div>
                      <div className="text-xs font-black text-slate-900 dark:text-white">
                        {top3[0]?.name || 'Leader'} · {top3[0]?.total ?? top3[0]?.total_points ?? top3[0]?.points ?? 0} Total Points
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => handleOpenShare(`${eventInfo?.name || 'Tournament'} Standings`, `🏆 ${top3[0]?.name || 'Leader'} leads the ${eventInfo?.name || 'Tournament'} with ${top3[0]?.total ?? top3[0]?.total_points ?? top3[0]?.points ?? 0} pts! Check live standings: ${window.location.href}`)}
                    className="text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>Share Table</span> 📤
                  </button>
                </div>
              )}

              {/* High-Density Compact Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-md transition-all duration-300">
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">{currentSportTitle}</h3>
                    {standingsSport === 'championship' && <Sparkles size={12} className="text-amber-500" />}
                    {safeStandings.length > 0 && (
                      <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-full border border-blue-500/20">
                        {safeStandings.length} Teams
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleOpenShare(currentSportTitle, window.location.href)}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-semibold flex items-center gap-1 cursor-pointer py-1 px-1.5"
                    >
                      <Share2 size={11} /> Share
                    </button>
                    <button
                      onClick={() => setIsStandingsCollapsed(prev => !prev)}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-bold flex items-center gap-1 cursor-pointer py-1 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <span>{isStandingsCollapsed ? 'Expand Log' : 'Collapse'}</span>
                      {isStandingsCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    </button>
                  </div>
                </div>

                {/* Collapsed Summary Bar */}
                {isStandingsCollapsed && (
                  <div 
                    onClick={() => setIsStandingsCollapsed(false)}
                    className="px-3.5 py-2.5 bg-gradient-to-r from-amber-500/10 via-slate-50 to-blue-500/10 dark:via-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs truncate">
                      {top3.map((t, idx) => (
                        <span key={t?.code || idx} className="flex items-center gap-1 shrink-0 font-bold">
                          <span>{idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉'}</span>
                          <span className="text-slate-900 dark:text-white truncate max-w-[90px]">{t?.name || 'Team'}</span>
                          <span className="text-slate-500 dark:text-slate-400 font-normal">({t?.total ?? t?.total_points ?? t?.points ?? 0}p)</span>
                          {idx < top3.length - 1 && <span className="text-slate-300 dark:text-slate-700">·</span>}
                        </span>
                      ))}
                    </div>
                    <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline shrink-0 ml-2">
                      Full Table →
                    </span>
                  </div>
                )}

                {!isStandingsCollapsed && (
                  <>
                {loadingStandings ? (
                  <div className="p-4 space-y-2">
                    <Skeleton className="h-8 w-full bg-slate-200 dark:bg-slate-800" />
                    <Skeleton className="h-8 w-full bg-slate-200 dark:bg-slate-800" />
                    <Skeleton className="h-8 w-full bg-slate-200 dark:bg-slate-800" />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-100/90 dark:bg-slate-950/95 backdrop-blur-md z-10">
                        <tr className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                          <th className="py-2.5 px-3 text-center w-10">#</th>
                          <th className="py-2.5 px-3 text-left">Team</th>
                          {isPlacement ? (
                            <>
                              <th className="py-2.5 px-2 text-center">🥇</th>
                              <th className="py-2.5 px-2 text-center">🥈</th>
                              <th className="py-2.5 px-2 text-center">🥉</th>
                              <th className="py-2.5 px-2 text-center text-amber-600 dark:text-amber-400">Medals</th>
                            </>
                          ) : publicSportSystem === 'sets_games' ? (
                            <>
                              <th className="py-2.5 px-2 text-center">P</th>
                              <th className="py-2.5 px-2 text-center">W</th>
                              <th className="py-2.5 px-2 text-center">L</th>
                              <th className="py-2.5 px-2 text-center">SW-SL</th>
                              <th className="py-2.5 px-2 text-center">S+/-</th>
                            </>
                          ) : publicSportSystem === 'cricket_runs' ? (
                            <>
                              <th className="py-2.5 px-2 text-center">P</th>
                              <th className="py-2.5 px-2 text-center">W</th>
                              <th className="py-2.5 px-2 text-center">T</th>
                              <th className="py-2.5 px-2 text-center">L</th>
                              <th className="py-2.5 px-2 text-center">NRR</th>
                            </>
                          ) : publicSportSystem === 'bonus_points' ? (
                            <>
                              <th className="py-2.5 px-2 text-center">P</th>
                              <th className="py-2.5 px-2 text-center">W</th>
                              <th className="py-2.5 px-2 text-center">D</th>
                              <th className="py-2.5 px-2 text-center">L</th>
                              <th className="py-2.5 px-2 text-center">BP</th>
                            </>
                          ) : (
                            <>
                              <th className="py-2.5 px-2 text-center">P</th>
                              <th className="py-2.5 px-2 text-center">W</th>
                              <th className="py-2.5 px-2 text-center">D</th>
                              <th className="py-2.5 px-2 text-center">L</th>
                              <th className="py-2.5 px-2 text-center">+/-</th>
                            </>
                          )}
                          <th className="py-2.5 px-3 text-right text-blue-600 dark:text-blue-400">PTS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {safeStandings.map((team, idx) => {
                          if (!team) return null;
                          const rank = idx + 1;
                          const teamObj = (Array.isArray(eventInfo?.teams) ? eventInfo.teams : []).find(t => t?.code === team?.code || String(t?.id) === String(team?.id)) || team;
                          const isFollowed = followedEntity && (String(followedEntity?.id || followedEntity) === String(teamObj?.id || team?.id));
                          const pointsVal = team?.total ?? team?.total_points ?? team?.points ?? 0;
                          const gd = team?.gd !== undefined ? team.gd : ((team?.pf != null && team?.pa != null) ? (team.pf - team.pa) : (team?.goal_diff ?? 0));
                          const sDiff = team?.sets_diff !== undefined ? team.sets_diff : ((team?.sets_won || 0) - (team?.sets_lost || 0));
                          const nrrStr = team?.nrr_formatted || (team?.net_run_rate !== undefined ? Number(team.net_run_rate).toFixed(3) : (team?.nrr !== undefined ? Number(team.nrr).toFixed(3) : '0.000'));

                          const isMatchingFilter = selectedTeamFilter !== 'All' && (
                            team?.code === selectedTeamFilter ||
                            (team?.name || '').toLowerCase().includes(selectedTeamFilter.toLowerCase())
                          );
                          const isDimmed = selectedTeamFilter !== 'All' && !isMatchingFilter;

                          return (
                            <tr
                              key={team?.code || team?.id || idx}
                              className={`transition-all duration-150 ${isMatchingFilter
                                  ? 'bg-amber-500/15 dark:bg-amber-500/20 ring-1 ring-amber-400/60 font-bold'
                                  : isDimmed
                                    ? 'opacity-35 hover:opacity-90'
                                    : isFollowed
                                      ? 'bg-blue-500/10 dark:bg-blue-600/15'
                                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                            >
                              <td className="py-2 px-3 text-center"><RankBadge rank={rank} /></td>
                              <td className="py-2 px-3">
                                <div className="flex items-center gap-2">
                                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: team?.color || '#3b82f6' }} />
                                  <span className="font-bold text-slate-900 dark:text-white truncate max-w-[130px]">{team?.name || 'Team'}</span>
                                  {isFollowed && (
                                    <span className="text-[9px] font-bold text-blue-600 dark:text-blue-400 bg-blue-500/15 px-1.5 py-0.5 rounded shrink-0">★</span>
                                  )}
                                </div>
                              </td>
                              {isPlacement ? (
                                <>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.gold ?? team.gold_count ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.silver ?? team.silver_count ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.bronze ?? team.bronze_count ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-black font-mono text-amber-600 dark:text-amber-400">
                                    {team.medals ?? ((team.gold ?? team.gold_count ?? 0) + (team.silver ?? team.silver_count ?? 0) + (team.bronze ?? team.bronze_count ?? 0))}
                                  </td>
                                </>
                              ) : publicSportSystem === 'sets_games' ? (
                                <>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.played ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.won ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.lost ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-mono text-slate-700 dark:text-slate-300">{team.sets_won ?? 0}-{team.sets_lost ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-mono text-slate-600 dark:text-slate-300">{sDiff > 0 ? `+${sDiff}` : sDiff}</td>
                                </>
                              ) : publicSportSystem === 'cricket_runs' ? (
                                <>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.played ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.won ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.tied ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.lost ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-mono text-[11px] text-blue-600 dark:text-blue-400">{nrrStr}</td>
                                </>
                              ) : publicSportSystem === 'bonus_points' ? (
                                <>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.played ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.won ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.drawn ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.lost ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-bold text-purple-600 dark:text-purple-400">+{team.bonus_points || team.bonus_pts || 0}</td>
                                </>
                              ) : (
                                <>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.played ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.won ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.drawn ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-700 dark:text-slate-300">{team.lost ?? 0}</td>
                                  <td className="py-2 px-2 text-center font-semibold text-slate-500 dark:text-slate-400 font-mono">{gd > 0 ? `+${gd}` : gd}</td>
                                </>
                              )}
                              <td className="py-2 px-3 text-right font-black font-mono text-sm text-blue-600 dark:text-blue-400">
                                {pointsVal}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                </>
                )}
              </div>

              {/* ============================================================== */}
              {/* CARD 2: ⚡ SWIPEABLE FAN & SPONSOR HUB (COLLAPSIBLE DECK)       */}
              {/* ============================================================== */}
              <div className="space-y-2">
                {/* Deck Top Control Bar */}
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 cursor-pointer" onClick={() => setIsSpiritCollapsed(prev => !prev)}>
                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      ⚡ {sponsorsList.length > 0 ? 'Fan & Sponsor Hub' : 'Fan Spirit Cup'}
                    </span>
                    {deckCards.length > 1 && !isSpiritCollapsed && (
                      <span className="text-[9px] text-amber-600 dark:text-amber-400 font-bold bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded-full">
                        Swipe ← →
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {deckCards.length > 1 && !isSpiritCollapsed && (
                      <div className="flex items-center gap-1 mr-1">
                        <button
                          onClick={() => scrollDeckBy(-1)}
                          className="w-6 h-6 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shadow-xs"
                          aria-label="Previous card"
                        >
                          <ChevronLeft size={13} />
                        </button>
                        <button
                          onClick={() => scrollDeckBy(1)}
                          className="w-6 h-6 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shadow-xs"
                          aria-label="Next card"
                        >
                          <ChevronRight size={13} />
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => setIsSpiritCollapsed(prev => !prev)}
                      className="text-[11px] text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300 font-bold flex items-center gap-0.5 cursor-pointer py-0.5 px-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                    >
                      <span>{isSpiritCollapsed ? 'Open Hub' : 'Collapse'}</span>
                      {isSpiritCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                    </button>
                  </div>
                </div>

                {/* Collapsed Summary Bar */}
                {isSpiritCollapsed ? (
                  <div
                    onClick={() => setIsSpiritCollapsed(false)}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-3.5 py-2.5 flex items-center justify-between cursor-pointer shadow-sm"
                  >
                    <div className="flex items-center gap-2 text-xs truncate">
                      <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1">
                        <span>⚡ Spirit Leader:</span>
                        <span className="text-slate-900 dark:text-white font-black truncate max-w-[120px]">
                          {cheerRankings[0]?.name || 'House Leader'}
                        </span>
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        ({cheerRankings[0]?.count?.toLocaleString() || 0} cheers)
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline shrink-0 ml-2">
                      Cheer Now 🔥
                    </span>
                  </div>
                ) : (
                  <>
                    {/* Horizontal Snap Carousel */}
                    <div
                      ref={deckRef}
                      onScroll={handleDeckScroll}
                      className={`flex gap-3 overflow-x-auto snap-x snap-mandatory scrollbar-none pb-1 ${deckCards.length > 1 ? 'pr-4' : ''}`}
                    >
                      {/* SLIDE 1: TITLE-SPONSORED FAN SPIRIT CUP */}
                      <div className={`snap-start shrink-0 ${deckCards.length > 1 ? 'w-[90%]' : 'w-full'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-md flex flex-col justify-between`}>
                        <div className="px-3.5 py-2.5 bg-gradient-to-r from-amber-500/15 via-slate-50 to-blue-500/10 dark:via-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                          <div className="min-w-0 pr-2">
                            <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                              <span>⚡ Fan Spirit Cup</span>
                              <span className={`text-[9px] font-black uppercase px-1.5 py-0.2 border rounded-full ${
                                cheersRemaining > 0
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/30 animate-pulse'
                                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                              }`}>
                                {cheersRemaining > 0 ? `${cheersRemaining}/${MAX_SPIRIT_CHEERS} Left` : `✅ ${MAX_SPIRIT_CHEERS}/${MAX_SPIRIT_CHEERS} Used`}
                              </span>
                            </div>
                            <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                              {titleSponsor ? (
                                <>Powered by <strong className="text-amber-600 dark:text-amber-400">{titleSponsor.title}</strong> · Tap to cheer!</>
                              ) : (
                                'Tap your house to push them to the Grandstand Shield'
                              )}
                            </p>
                          </div>
                          {deckCards.length > 1 && (
                            <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-950 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
                              1 / {deckCards.length}
                            </span>
                          )}
                        </div>

                        <div className="p-3.5 space-y-2.5">
                          {/* Grandstand Decibel Energy Bar */}
                          <div className="bg-slate-50 dark:bg-slate-950/80 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                            <div className="flex justify-between items-center text-[10px] font-bold">
                              <span className="text-slate-600 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" /> Live Crowd Energy
                              </span>
                              <span className="text-amber-600 dark:text-amber-400 font-mono">
                                {totalCrowdCheers.toLocaleString()} Total Cheers
                              </span>
                            </div>

                            <div className="h-2.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full flex overflow-hidden shadow-inner">
                              {cheerRankings.map((team) => (
                                <div
                                  key={team.code || team.id || team.name}
                                  className="h-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(team.pct, 3)}%`,
                                    backgroundColor: team.color
                                  }}
                                  title={`${team.name}: ${team.count} (${team.pct}%)`}
                                />
                              ))}
                            </div>

                            <div className="flex flex-wrap items-center justify-between text-[9px] text-slate-600 dark:text-slate-400 font-bold gap-x-2 gap-y-1 px-0.5">
                              {cheerRankings.slice(0, 4).map((team) => (
                                <span key={team.code || team.id || team.name} className="flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: team.color }} />
                                  <span className="truncate max-w-[80px]">{team.name}</span>
                                  <span className="font-mono text-slate-500 dark:text-slate-400">{team.pct}%</span>
                                </span>
                              ))}
                            </div>
                          </div>

                          {/* Interactive House Cheer Grid */}
                          <div className="grid grid-cols-2 gap-2">
                            {availableTeams.map((team, idx) => {
                              const identifier = String(team.code || team.id || team.name);
                              const isPopping = poppingHouse === identifier;
                              const count = getTeamCheerCount(team);
                              const color = team.color || TEAM_PALETTE[idx % TEAM_PALETTE.length];
                              const emoji = CHEER_EMOJIS[idx % CHEER_EMOJIS.length];

                              return (
                                <button
                                  key={identifier}
                                  onClick={() => handleCheer(team)}
                                  disabled={cheersRemaining <= 0}
                                  className={`relative overflow-hidden bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-xl p-2 flex items-center justify-between transition-all group shadow-xs ${
                                    cheersRemaining <= 0
                                      ? 'opacity-65 cursor-not-allowed'
                                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 cursor-pointer'
                                  } ${
                                    isPopping ? 'scale-105 ring-2 ring-amber-400 bg-amber-500/10' : ''
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                                    <div className="text-left min-w-0">
                                      <div className="text-[11px] font-bold text-slate-900 dark:text-white truncate">
                                        {team.name || 'Team'}
                                      </div>
                                      <div className="text-[9px] font-mono font-bold text-slate-500 dark:text-slate-400">
                                        {count.toLocaleString()} cheers
                                      </div>
                                    </div>
                                  </div>
                                  <span className={`text-base transition-transform shrink-0 ml-1 ${cheersRemaining > 0 ? 'group-hover:scale-125' : ''}`}>
                                    {emoji}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          {cheersRemaining <= 0 || cheerLimitNotice ? (
                            <div className="text-[10px] text-center font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-xl py-1.5 px-3">
                              🎉 Thank you for cheering! You used all {MAX_SPIRIT_CHEERS} fan cheers.
                            </div>
                          ) : (
                            <p className="text-[9px] text-center text-slate-500 dark:text-slate-400">
                              Each fan gets {MAX_SPIRIT_CHEERS} cheers · {cheersRemaining} left · Real-time grandstand energy!
                            </p>
                          )}
                        </div>
                      </div>

                      {/* SLIDE 2: SPONSOR BOOTH PERK / DIGITAL VOUCHER */}
                      {voucherSponsor && (() => {
                        const slideNum = deckCards.indexOf('voucher') + 1;
                        const isClaimed = Boolean(claimedVouchers[voucherSponsor.id]);
                        return (
                          <div className={`snap-start shrink-0 ${deckCards.length > 1 ? 'w-[90%]' : 'w-full'} bg-gradient-to-br from-emerald-50 via-white to-slate-50 dark:from-emerald-950/70 dark:via-slate-900 dark:to-slate-900 border border-emerald-500/40 rounded-2xl overflow-hidden shadow-md flex flex-col justify-between`}>
                            <div className="px-3.5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20 flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-base">🎁</span>
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-emerald-700 dark:text-emerald-300 truncate">Official Sponsor Perk</div>
                                  <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                                    Presented by <strong className="text-slate-900 dark:text-white">{voucherSponsor.title}</strong>
                                  </p>
                                </div>
                              </div>
                              <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-400 bg-white dark:bg-slate-950 px-2 py-0.5 rounded-md border border-emerald-500/30 shrink-0">
                                {slideNum} / {deckCards.length}
                              </span>
                            </div>

                            <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-center">
                              <div className="bg-white dark:bg-slate-950/90 border border-emerald-500/30 rounded-xl p-3 text-center space-y-1 shadow-xs">
                                <span className="text-[9px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
                                  Match-Day Spectator Pass
                                </span>
                                <div className="text-sm font-black text-slate-900 dark:text-white">
                                  {voucherSponsor.voucher_title}
                                </div>
                                {voucherSponsor.voucher_description && (
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {voucherSponsor.voucher_description}
                                  </p>
                                )}
                              </div>

                              <button
                                onClick={() => handleClaimVoucher(voucherSponsor)}
                                disabled={isClaimed}
                                className={`w-full py-2.5 font-black text-xs rounded-xl transition-all ${
                                  isClaimed
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/40 cursor-default'
                                    : 'bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white shadow-md shadow-emerald-600/30 cursor-pointer'
                                }`}
                              >
                                {isClaimed
                                  ? '✅ Pass Claimed! Show This Screen at Booth'
                                  : `🎟️ Tap to Claim Pass (${(voucherSponsor.claims_count || 0)} claimed)`}
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {/* SLIDE 3: SPONSORED MARQUEE MATCH SPOTLIGHT */}
                      {nextMarqueeFixture && (() => {
                        const slideNum = deckCards.indexOf('marquee') + 1;
                        const isLiveMatch = nextMarqueeFixture.status === 'live' || nextMarqueeFixture.status === 'in_progress';
                        const matchSponsor = sponsorsList.find(s => s.sponsor_tier === 'gold') || titleSponsor;
                        return (
                          <div className={`snap-start shrink-0 ${deckCards.length > 1 ? 'w-[90%]' : 'w-full'} bg-gradient-to-br from-blue-50 via-white to-slate-50 dark:from-blue-950/70 dark:via-slate-900 dark:to-slate-900 border border-blue-500/40 rounded-2xl overflow-hidden shadow-md flex flex-col justify-between`}>
                            <div className="px-3.5 py-2.5 bg-blue-500/10 border-b border-blue-500/20 flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-base">{isLiveMatch ? '🔴' : '⏱️'}</span>
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-blue-700 dark:text-blue-300 truncate">
                                    {isLiveMatch ? 'Live Featured Match' : 'Marquee Match Next'}
                                  </div>
                                  <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                                    {matchSponsor
                                      ? <>Brought to you by <strong className="text-slate-900 dark:text-white">{matchSponsor.title}</strong></>
                                      : `${nextMarqueeFixture.sport_name || 'Sport'} · ${nextMarqueeFixture.venue_name || 'Main Venue'}`}
                                  </p>
                                </div>
                              </div>
                              <span className="text-[9px] font-bold text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950 px-2 py-0.5 rounded-md border border-blue-500/30 shrink-0">
                                {slideNum} / {deckCards.length}
                              </span>
                            </div>

                            <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-center">
                              <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-center justify-between shadow-xs">
                                <div className="text-center flex-1 min-w-0">
                                  <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                                    {nextMarqueeFixture.team_a_name || nextMarqueeFixture.event_name || 'Team A'}
                                  </div>
                                  {isLiveMatch && (
                                    <div className="text-lg font-black font-mono text-blue-600 dark:text-blue-400">
                                      {nextMarqueeFixture.score_a ?? 0}
                                    </div>
                                  )}
                                </div>
                                <div className="px-3 text-center shrink-0">
                                  <div className="text-[10px] font-black text-rose-500 uppercase">
                                    {nextMarqueeFixture.team_b_name ? 'VS' : 'EVENT'}
                                  </div>
                                  <div className="text-[9px] text-slate-400 font-mono">
                                    {nextMarqueeFixture.scheduled_at
                                      ? new Date(nextMarqueeFixture.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                      : (nextMarqueeFixture.sport_name || 'Upcoming')}
                                  </div>
                                </div>
                                <div className="text-center flex-1 min-w-0">
                                  <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                                    {nextMarqueeFixture.team_b_name || nextMarqueeFixture.sport_name || 'Heat'}
                                  </div>
                                  {isLiveMatch && nextMarqueeFixture.team_b_name && (
                                    <div className="text-lg font-black font-mono text-blue-600 dark:text-blue-400">
                                      {nextMarqueeFixture.score_b ?? 0}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <button
                                onClick={() => setActiveTab('fixtures')}
                                className="w-full flex items-center justify-between text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 rounded-xl px-3 py-2 cursor-pointer transition-colors"
                              >
                                <span>📅 View All {scheduleTabLabel} &amp; Times</span>
                                <span>Open →</span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {/* SLIDE 4: OFFICIAL TOURNAMENT PARTNERS */}
                      {sponsorsList.length > 0 && (() => {
                        const slideNum = deckCards.indexOf('partners') + 1;
                        return (
                          <div className={`snap-start shrink-0 ${deckCards.length > 1 ? 'w-[90%]' : 'w-full'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-md flex flex-col justify-between`}>
                            <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-base">🤝</span>
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-slate-900 dark:text-white truncate">Tournament Partners</div>
                                  <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">Thank you to our proud sponsors</p>
                                </div>
                              </div>
                              <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-950 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
                                {slideNum} / {deckCards.length}
                              </span>
                            </div>

                            <div className="p-3 grid grid-cols-2 gap-2 flex-1 items-center">
                              {sponsorsList.slice(0, 4).map((sp) => (
                                <button
                                  key={sp.id}
                                  onClick={() => handleSponsorClick(sp)}
                                  className={`bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border rounded-xl p-2.5 text-center transition-all cursor-pointer ${
                                    sp.sponsor_tier === 'title'
                                      ? 'border-amber-500/40'
                                      : 'border-slate-200 dark:border-slate-700'
                                  }`}
                                >
                                  <span className={`text-[8px] font-black uppercase block mb-0.5 ${
                                    sp.sponsor_tier === 'title' ? 'text-amber-600 dark:text-amber-400' :
                                    sp.sponsor_tier === 'gold' ? 'text-yellow-600 dark:text-yellow-400' :
                                    'text-blue-600 dark:text-blue-400'
                                  }`}>
                                    {sp.sponsor_tier === 'title' ? '🥇 Title' : sp.sponsor_tier === 'gold' ? '🥈 Gold' : '🤝 Partner'}
                                  </span>
                                  <span className="text-xs font-black text-slate-900 dark:text-white truncate block">
                                    {sp.title}
                                  </span>
                                  {sp.tagline && (
                                    <span className="text-[9px] text-slate-500 dark:text-slate-400 truncate block">
                                      {sp.tagline}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Pagination Dots */}
                    {deckCards.length > 1 && (
                      <div className="flex items-center justify-center gap-1.5 pt-0.5">
                        {deckCards.map((key, idx) => (
                          <button
                            key={key}
                            onClick={() => scrollToDeckCard(idx)}
                            aria-label={`Go to card ${idx + 1}`}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === activeDeckIdx
                                ? 'w-4 bg-amber-500 dark:bg-amber-400'
                                : 'w-1.5 bg-slate-300 dark:bg-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {/* ============================================================ */}
        {/* TAB 3: MATCHES & FIXTURES */}
        {/* ============================================================ */}
        {activeTab === 'fixtures' && (
          <div className="space-y-3">
            {/* Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-1">
              <button
                onClick={() => setFixtureFilter('All')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${fixtureFilter === 'All' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
              >
                All Sports
              </button>
              {sportsList.map(s => (
                <button
                  key={s.id}
                  onClick={() => setFixtureFilter(s.name)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${fixtureFilter === s.name ? 'bg-blue-600 text-white shadow-xs' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  {s.name}
                </button>
              ))}
            </div>

            {/* Fixtures List */}
            {loadingFixtures ? (
              <div className="space-y-2">
                <Skeleton className="h-16 w-full bg-slate-200 dark:bg-slate-900" />
                <Skeleton className="h-16 w-full bg-slate-200 dark:bg-slate-900" />
              </div>
            ) : (!Array.isArray(filteredFixturesList) || filteredFixturesList.length === 0) ? (
              <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center text-slate-500 dark:text-slate-400 text-xs shadow-xs">
                {selectedTeamFilter !== 'All'
                  ? `No fixtures or events found matching "${selectedTeamFilter}".`
                  : 'No fixtures scheduled for this filter.'}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredFixturesList.map((f) => {
                  if (!f) return null;
                  const isLive = f.status === 'live' || f.status === 'in_progress';
                  const isFinal = f.status === 'completed' || f.status === 'draw';
                  const isPlacementItem = !isHeadToHeadMatchFixture(f);
                  const cat = f.event_category || f.round || '';
                  const cleanTitle = cleanPlacementEventName(f.event_name || f.team_a_name || 'Event', cat);
                  const podiumArr = Array.isArray(f.podium_results) ? f.podium_results : [];

                  return (
                    <div
                      key={f.id}
                      className={`border rounded-2xl p-3 shadow-xs hover:border-blue-400 dark:hover:border-slate-700 transition-all ${isLive
                        ? 'border-rose-500/60 shadow-md shadow-rose-500/10 ring-1 ring-rose-500/30 bg-rose-50/40 dark:bg-gradient-to-r dark:from-rose-950/20 dark:to-slate-900'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{f.sport_name} · {f.venue_name || 'Main Venue'}</span>
                          {cat && (
                            <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0">
                              {cat}
                            </span>
                          )}
                        </div>
                        <span className={isLive ? 'text-rose-500 dark:text-rose-400 font-black animate-pulse flex items-center gap-1' : isFinal ? 'text-slate-400 dark:text-slate-500' : 'text-blue-600 dark:text-blue-400 font-semibold'}>
                          {isLive ? (
                            <>
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                              🔴 LIVE
                            </>
                          ) : isFinal ? (
                            f.scheduled_at ? `${new Date(f.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · FINAL` : 'FINAL'
                          ) : f.scheduled_at ? new Date(f.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'SCHEDULED'}
                        </span>
                      </div>

                      {isPlacementItem ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-bold text-xs text-slate-900 dark:text-white truncate">{cleanTitle}</div>
                            {podiumArr.length > 0 && (
                              <button
                                onClick={() => handleOpenShare(
                                  `${cleanTitle} Podium Results`,
                                  `🏆 ${cleanTitle} Podium:\n🥇 1st: ${formatPlacementCell(podiumArr, 1, { includePoints: false })}\n🥈 2nd: ${formatPlacementCell(podiumArr, 2, { includePoints: false })}\n🥉 3rd: ${formatPlacementCell(podiumArr, 3, { includePoints: false })}\nLive updates: ${window.location.href}`
                                )}
                                className="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <span>Share Podium</span> 📤
                              </button>
                            )}
                          </div>
                          {podiumArr.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                              <span className="px-2 py-0.5 rounded-lg bg-amber-100/90 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border border-amber-300/50 dark:border-amber-700/50">
                                🥇 1st: {formatPlacementCell(podiumArr, 1, { includePoints: false })}
                              </span>
                              {formatPlacementCell(podiumArr, 2, { includePoints: false }) !== '—' && (
                                <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                  🥈 2nd: {formatPlacementCell(podiumArr, 2, { includePoints: false })}
                                </span>
                              )}
                              {formatPlacementCell(podiumArr, 3, { includePoints: false }) !== '—' && (
                                <span className="px-2 py-0.5 rounded-lg bg-orange-100/80 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-800">
                                  🥉 3rd: {formatPlacementCell(podiumArr, 3, { includePoints: false })}
                                </span>
                              )}
                            </div>
                          ) : f.team_b_name ? (
                            <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">{f.team_b_name}</div>
                          ) : (
                            <div className="text-[11px] text-slate-400 dark:text-slate-500">Scheduled Event</div>
                          )}
                        </div>
                      ) : (() => {
                        const hasScore = hasRecordedMatchScore(f);
                        const sideA = formatTeamSideScore(f, 'A');
                        const sideB = formatTeamSideScore(f, 'B');
                        const subline = formatMatchScoreSubline(f);
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: f.team_a_color || '#3b82f6' }} />
                                <span className="font-bold text-xs text-slate-900 dark:text-white truncate max-w-[130px]">{f.team_a_name}</span>
                              </div>
                              <div className="text-right font-mono">
                                <span className="text-sm font-black text-slate-900 dark:text-white">{hasScore ? sideA.primary : '—'}</span>
                                {sideA.secondary && (
                                  <span className="text-[10px] text-slate-400 block">{sideA.secondary}</span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: f.team_b_color || '#ef4444' }} />
                                <span className="font-bold text-xs text-slate-900 dark:text-white truncate max-w-[130px]">{f.team_b_name}</span>
                              </div>
                              <div className="text-right font-mono">
                                <span className="text-sm font-black text-slate-900 dark:text-white">{hasScore ? sideB.primary : '—'}</span>
                                {sideB.secondary && (
                                  <span className="text-[10px] text-slate-400 block">{sideB.secondary}</span>
                                )}
                              </div>
                            </div>

                            {hasScore && (
                              <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/60">
                                <div className="text-[10px] font-mono font-bold text-blue-600 dark:text-sky-400 bg-blue-500/5 rounded py-0.5 px-1.5 truncate">
                                  {subline || `${f.team_a_name} vs ${f.team_b_name}`}
                                </div>
                                <button
                                  onClick={() => handleOpenShare(
                                    `${f.team_a_name} vs ${f.team_b_name}`,
                                    `⚡ ${f.team_a_name} (${sideA.primary}) vs ${f.team_b_name} (${sideB.primary})\nLive updates: ${window.location.href}`
                                  )}
                                  className="text-[10px] text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer shrink-0 ml-2"
                                >
                                  <span>Share Score</span> 📤
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 4: LATEST OFFICIAL RESULT DETAILS */}
        {/* ============================================================ */}
        {activeTab === 'latest' && latestResult && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-lg transition-colors">
            <div className="bg-gradient-to-r from-amber-500 to-orange-500 p-4 text-slate-950 flex items-start justify-between">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-950">Official Result</span>
                <h2 className="text-base font-black leading-tight text-slate-950">{latestResult.eventName}</h2>
                <p className="text-xs text-amber-950 font-medium">{latestResult.sportName} · {latestResult.category}</p>
              </div>
              <button
                onClick={() => setActiveTab('standings')}
                className="px-2.5 py-1 text-xs font-bold rounded-lg bg-slate-950 text-white cursor-pointer hover:bg-slate-800 transition-colors"
              >
                Standings →
              </button>
            </div>

            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 dark:bg-slate-950/60 text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2.5 px-3 text-left">Place</th>
                  <th className="py-2.5 px-3 text-left">Team &amp; Competitor</th>
                  <th className="py-2.5 px-3 text-right">Mark / Time</th>
                  <th className="py-2.5 px-3 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {latestResult.results?.map((r, rIdx) => (
                  <tr key={`${r.placement || 'P'}-${r.teamId}-${rIdx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {r.placement === 1 ? '🥇 1st' : r.placement === 2 ? '🥈 2nd' : r.placement === 3 ? '🥉 3rd' : `#${r.placement}`}
                    </td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: r.teamColor || '#64748b' }} />
                        <span className="font-bold text-slate-900 dark:text-white">{r.teamName}</span>
                      </div>
                      {(r.athleteName || r.athlete_name) && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 pl-4 font-normal">
                          🏃 {r.athleteName || r.athlete_name}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {r.distanceFormatted || r.timeFormatted || '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-black text-amber-600 dark:text-amber-400 whitespace-nowrap">
                      +{r.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      </main>

      {/* 5. FULL-SCREEN STORY REEL MODAL (Instagram-style tap-nav & segmented progress) */}
      {activeStory && (() => {
        const currentIdx = storiesList.findIndex(st => st.id === activeStory.id);
        const hasPrev = currentIdx > 0;
        const hasNext = currentIdx < storiesList.length - 1;

        return (
          <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between select-none">
            {/* Multi-story Segmented Progress Bars */}
            <div className="absolute top-2.5 left-3 right-3 z-30 flex items-center gap-1.5">
              {storiesList.map((s, idx) => {
                const isPast = idx < currentIdx;
                const isCurrent = idx === currentIdx;
                return (
                  <div key={s.id || idx} className="h-1 flex-1 bg-white/20 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-white rounded-full transition-all duration-75 ${isPast ? 'w-full' : isCurrent ? '' : 'w-0'
                        }`}
                      style={isCurrent ? { width: `${storyProgress}%` } : {}}
                    />
                  </div>
                );
              })}
            </div>

            {/* Modal Header */}
            <div className="absolute top-5 left-4 right-4 z-30 flex items-center justify-between text-white">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-600 border border-white/20 flex items-center justify-center font-bold text-xs shadow-md">
                  {activeStory.author_name?.slice(0, 2).toUpperCase() || 'MD'}
                </div>
                <div>
                  <span className="text-xs font-black drop-shadow text-white block leading-tight">
                    {activeStory.story_title || activeStory.author_name || 'Live Moment'}
                  </span>
                  <span className="text-[10px] text-slate-300 font-medium">
                    {activeStory.sport_name ? `${activeStory.sport_name} · ` : ''}Story {currentIdx + 1} of {storiesList.length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleOpenShare(activeStory.caption || 'Tournament Live Moment', window.location.href)}
                  className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 backdrop-blur-md flex items-center justify-center text-white cursor-pointer border border-white/10"
                  aria-label="Share story"
                >
                  <Share2 size={13} />
                </button>
                <button
                  onClick={() => setActiveStory(null)}
                  className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 backdrop-blur-md flex items-center justify-center text-white cursor-pointer border border-white/10 text-sm font-bold"
                  aria-label="Close story"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Left / Right Interactive Tap Zones for Story Navigation */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (hasPrev) {
                  setActiveStory(storiesList[currentIdx - 1]);
                  setStoryProgress(0);
                }
              }}
              className="absolute left-0 top-16 bottom-24 w-1/3 z-20 cursor-pointer focus:outline-none"
              aria-label="Previous story"
            />
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (hasNext) {
                  setActiveStory(storiesList[currentIdx + 1]);
                  setStoryProgress(0);
                } else {
                  setActiveStory(null);
                }
              }}
              className="absolute right-0 top-16 bottom-24 w-1/3 z-20 cursor-pointer focus:outline-none"
              aria-label="Next story"
            />

            {/* Story Media (Photo or Looping Video) */}
            <div className="flex-1 flex items-center justify-center relative bg-black">
              {activeStory.media_type === 'video' ? (
                <video
                  key={activeStory.media_url}
                  src={activeStory.media_url}
                  autoPlay
                  playsInline
                  loop
                  className="w-full h-full object-contain"
                />
              ) : (
                <img
                  key={activeStory.media_url}
                  src={activeStory.media_url}
                  alt="Story"
                  className="w-full h-full object-contain"
                  onError={(e) => { e.target.src = 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&q=80'; }}
                />
              )}

              {/* Story Caption Overlay */}
              {activeStory.caption && (
                <div className="absolute bottom-6 left-4 right-4 z-30 bg-slate-950/85 backdrop-blur-md border border-white/10 p-3.5 rounded-2xl shadow-xl">
                  <p className="text-xs font-semibold text-white mb-2 leading-relaxed">{activeStory.caption}</p>
                  <div className="flex justify-between items-center text-[10px] text-slate-400">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Zap size={11} className="text-amber-400 fill-amber-400" /> FixtureGrid Live Pulse
                    </span>
                    <span className="text-[10px] text-slate-400">Tap sides to skip</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 6. 1-TAP SOCIAL SHARING MODAL SHEET */}
      {shareDialog && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 max-w-sm w-full space-y-4 shadow-2xl animate-in slide-in-from-bottom duration-200">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">Share Live Moment 📤</h3>
              <button onClick={() => setShareDialog(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-white text-base cursor-pointer">✕</button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-medium line-clamp-2">
              "{shareDialog.title}"
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={handleShareToWhatsApp}
                className="p-3 bg-emerald-50 dark:bg-emerald-600/20 hover:bg-emerald-100 dark:hover:bg-emerald-600/30 border border-emerald-300 dark:border-emerald-500/40 rounded-2xl flex flex-col items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer transition-all active:scale-95"
              >
                <span className="text-xl">💬</span>
                <span>WhatsApp</span>
              </button>

              <button
                onClick={handleCopyLink}
                className="p-3 bg-blue-50 dark:bg-blue-600/20 hover:bg-blue-100 dark:hover:bg-blue-600/30 border border-blue-300 dark:border-blue-500/40 rounded-2xl flex flex-col items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-300 cursor-pointer transition-all active:scale-95"
              >
                <span className="text-xl">{copied ? '✓' : '🔗'}</span>
                <span>{copied ? 'Copied!' : 'Copy Link'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. FLOATING MOBILE-FIRST THUMB DOCK (Visible across mobile and desktop) */}
      <nav className="fixed bottom-3 left-4 right-4 z-40 max-w-md mx-auto bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800/90 rounded-2xl p-1.5 shadow-2xl flex items-center justify-around transition-colors">
        <button
          onClick={() => setActiveTab('standings')}
          className={`flex-1 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-all cursor-pointer active:scale-90 ${activeTab === 'standings'
            ? 'text-blue-600 dark:text-blue-400 font-black'
            : 'text-slate-500 dark:text-slate-400 font-semibold hover:text-slate-800 dark:hover:text-slate-200'
            }`}
        >
          <Trophy size={17} />
          <span className="text-[10px] tracking-tight">Standings</span>
        </button>

        <button
          onClick={() => setActiveTab('fixtures')}
          className={`flex-1 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-all cursor-pointer active:scale-90 ${activeTab === 'fixtures'
            ? 'text-blue-600 dark:text-blue-400 font-black'
            : 'text-slate-500 dark:text-slate-400 font-semibold hover:text-slate-800 dark:hover:text-slate-200'
            }`}
        >
          <Calendar size={17} />
          <span className="text-[10px] tracking-tight">{scheduleTabLabel}</span>
        </button>

        <button
          onClick={() => setActiveTab('feed')}
          className={`flex-1 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-all cursor-pointer active:scale-90 ${activeTab === 'feed'
            ? 'text-blue-600 dark:text-blue-400 font-black'
            : 'text-slate-500 dark:text-slate-400 font-semibold hover:text-slate-800 dark:hover:text-slate-200'
            }`}
        >
          <div className="relative">
            <Camera size={17} />
            <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 animate-pulse" />
          </div>
          <span className="text-[10px] tracking-tight">FanZone</span>
        </button>

        {latestResult && (
          <button
            onClick={() => setActiveTab('latest')}
            className={`flex-1 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-all cursor-pointer active:scale-90 ${activeTab === 'latest'
              ? 'text-amber-600 dark:text-amber-400 font-black'
              : 'text-amber-600/70 dark:text-amber-400/70 font-semibold hover:text-amber-700 dark:hover:text-amber-300'
              }`}
          >
            <Zap size={17} className="fill-amber-500/20" />
            <span className="text-[10px] tracking-tight">Result</span>
          </button>
        )}
      </nav>

      {/* Footer Branding */}
      <footer className="mt-8 mb-16 sm:mb-6 text-center text-xs text-slate-500">
        <p>FixtureGrid Live FanZone · Real-Time Tournament Broadcast</p>
      </footer>
    </div>
  );
}
