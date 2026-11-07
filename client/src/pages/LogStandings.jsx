import { useState, useEffect, useMemo } from 'react';
import { useLogStandings } from '../hooks/useStandings.js';
import { useSports, useSettings } from '../hooks/useFixtures.js';
import TeamPill from '../components/TeamPill.jsx';
import { Maximize2, Play, Pause, ChevronLeft, ChevronRight, X, Sparkles } from 'lucide-react';

export default function LogStandings() {
  const { data: sports = [], isLoading: loadingSports } = useSports();
  const { data: settings } = useSettings();
  const { data: log = [], isLoading: loadingLog } = useLogStandings();
  const [isProjectorMode, setIsProjectorMode] = useState(false);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [slideDuration, setSlideDuration] = useState(5); // in seconds

  // Dynamically generate slides based on configured sports using full discipline names
  const slides = useMemo(() => {
    const list = [
      { id: 'overall', title: 'Overall Championship Log', subtitle: 'All Sports Combined Points' }
    ];
    sports.forEach(sport => {
      list.push({
        id: `sport_${sport.id}`,
        sportId: sport.id,
        sportName: sport.name,
        title: `${sport.name} Standings`,
        subtitle: `${sport.name} Championship Log Points`
      });
    });
    list.push({ id: 'medals', title: 'Medal Leaderboard', subtitle: 'Championship Medal Standings' });
    return list;
  }, [sports]);

  // Keep slide index within range if sports change
  useEffect(() => {
    if (slides.length > 0 && currentSlideIndex >= slides.length) {
      setCurrentSlideIndex(0);
    }
  }, [slides.length, currentSlideIndex]);

  // Auto cycle effect
  useEffect(() => {
    if (!isProjectorMode || !isPlaying || slides.length === 0) return;
    const interval = setInterval(() => {
      setCurrentSlideIndex(prev => (prev + 1) % slides.length);
    }, slideDuration * 1000);
    return () => clearInterval(interval);
  }, [isProjectorMode, isPlaying, slideDuration, slides.length]);

  // Keyboard shortcut listener
  useEffect(() => {
    if (!isProjectorMode || slides.length === 0) return;
    const handleKeyDown = (e) => {
      if (e.key === 'ArrowRight') {
        setCurrentSlideIndex(prev => (prev + 1) % slides.length);
      } else if (e.key === 'ArrowLeft') {
        setCurrentSlideIndex(prev => (prev - 1 + slides.length) % slides.length);
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying(prev => !prev);
      } else if (e.key === 'Escape') {
        setIsProjectorMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProjectorMode, slides.length]);

  if (loadingLog || loadingSports) {
    return <div className="text-center py-12 text-gray-400">Loading log standings...</div>;
  }

  const maxTotal = Math.max(...(log?.map(d => d.total) || [1]), 1);

  const slide = slides[currentSlideIndex] || slides[0] || { id: 'overall', title: 'Overall Championship Log', subtitle: 'All Sports Combined Points' };

  const getSportPoints = (team, sport) => {
    if (!team || !sport) return 0;
    const pts = team.sport_points?.[sport.id] ?? team[sport.name];
    return pts !== undefined ? pts : 0;
  };

  // Dynamic sorting for active slide
  let displayTeams = [];
  if (slide.id === 'overall') {
    displayTeams = log || [];
  } else if (slide.id === 'medals') {
    displayTeams = [...(log || [])].sort((a, b) => b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.name.localeCompare(b.name));
  } else {
    const sportId = slide.sportId;
    const sportName = slide.sportName;
    displayTeams = [...(log || [])].sort((a, b) => {
      const ptsA = a.sport_points?.[sportId] ?? a[sportName] ?? 0;
      const ptsB = b.sport_points?.[sportId] ?? b[sportName] ?? 0;
      return (ptsB - ptsA) || a.name.localeCompare(b.name);
    });
  }

  const renderProjectorMode = () => {
    if (!isProjectorMode) return null;

    return (
      <div className="fixed inset-0 bg-slate-950 text-white z-50 flex flex-col p-8 overflow-hidden select-none font-sans">
        {/* Progress Bar Timer */}
        {isPlaying && (
          <div
            key={currentSlideIndex}
            className="absolute top-0 left-0 h-1 bg-blue-500 origin-left animate-projector-timer w-full"
            style={{ '--timer-duration': `${slideDuration}s` }}
          />
        )}

        {/* Header section */}
        <div className="flex justify-between items-center pb-4 border-b border-slate-800 mb-8">
          <div className="flex items-center gap-3">
            <div className="bg-blue-500/10 text-blue-400 p-2.5 rounded-xl border border-blue-500/20">
              <Sparkles className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold tracking-widest text-blue-500">Live Projector Mode</span>
              <h2 className="text-2xl font-extrabold tracking-tight mt-0.5">{slide.title}</h2>
              <p className="text-xs text-slate-400">{slide.subtitle}</p>
            </div>
          </div>

          {/* Controller buttons */}
          <div className="flex items-center gap-4 bg-slate-900/60 border border-slate-800/80 px-4 py-2 rounded-xl backdrop-blur-md">
            {/* Speed duration selector */}
            <div className="flex items-center gap-1.5 border-r border-slate-800 pr-4">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Speed:</span>
              <select
                value={slideDuration}
                onChange={(e) => setSlideDuration(parseInt(e.target.value))}
                className="bg-slate-950 border border-slate-800 rounded px-2 py-0.5 text-xs text-slate-300 focus:outline-none focus:border-blue-500 font-medium"
              >
                <option value={3}>3s</option>
                <option value={5}>5s</option>
                <option value={10}>10s</option>
                <option value={15}>15s</option>
                <option value={30}>30s</option>
              </select>
            </div>

            {/* Previous slide */}
            <button
              onClick={() => setCurrentSlideIndex(prev => (prev - 1 + slides.length) % slides.length)}
              className="p-1.5 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white cursor-pointer"
              title="Previous Slide (Left Arrow)"
            >
              <ChevronLeft size={18} />
            </button>

            {/* Play/Pause */}
            <button
              onClick={() => setIsPlaying(prev => !prev)}
              className="p-1.5 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white cursor-pointer"
              title={isPlaying ? "Pause Slideshow (Spacebar)" : "Start Slideshow (Spacebar)"}
            >
              {isPlaying ? <Pause size={18} /> : <Play size={18} />}
            </button>

            {/* Next slide */}
            <button
              onClick={() => setCurrentSlideIndex(prev => (prev + 1) % slides.length)}
              className="p-1.5 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white cursor-pointer"
              title="Next Slide (Right Arrow)"
            >
              <ChevronRight size={18} />
            </button>

            {/* Exit Projector Mode */}
            <button
              onClick={() => setIsProjectorMode(false)}
              className="p-1.5 hover:bg-red-500/20 rounded-lg transition-colors text-slate-400 hover:text-red-400 cursor-pointer border border-transparent hover:border-red-500/30"
              title="Exit Fullscreen (ESC)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Content Section (Large, clear tables) */}
        <div className="flex-1 flex flex-col justify-center max-w-6xl mx-auto w-full overflow-hidden">
          {slide.id === 'overall' && (
            <div className="w-full bg-slate-900/40 border border-slate-800/80 rounded-2xl p-6 backdrop-blur-sm overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs font-bold text-slate-400 uppercase tracking-wider">
                    <th className="py-3 px-3 text-center w-14">Rank</th>
                    <th className="py-3 px-4 min-w-[200px]">Team</th>
                    {sports.map(s => (
                      <th key={s.id} className="py-3 px-4 text-center font-bold text-slate-300 min-w-[120px]">
                        {s.name}
                      </th>
                    ))}
                    <th className="py-3 px-4 text-center text-blue-400 font-extrabold w-24">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {displayTeams.map((d, idx) => (
                    <tr key={d.code} className="hover:bg-slate-800/20 text-lg transition-all duration-150">
                      <td className="py-3 px-3 text-center">
                        <span className={`font-mono font-bold ${idx === 0 ? 'text-yellow-400 text-2xl' : idx === 1 ? 'text-slate-300 text-xl' : idx === 2 ? 'text-amber-600 text-xl' : 'text-slate-500'}`}>
                          {idx + 1}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <TeamPill code={d.code} name={d.name} logoUrl={d.logo_url} size="lg" />
                      </td>
                      {sports.map(s => {
                        const pts = getSportPoints(d, s);
                        return (
                          <td key={s.id} className="py-3 px-4 text-center font-mono text-slate-300">
                            {pts > 0 ? pts : '—'}
                          </td>
                        );
                      })}
                      <td className="py-3 px-4 text-center font-extrabold text-blue-400 font-mono text-xl">
                        {d.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {slide.id === 'medals' && (
            <div className="w-full bg-slate-900/40 border border-slate-800/80 rounded-2xl p-6 backdrop-blur-sm max-w-4xl mx-auto">
              <div className="grid grid-cols-7 gap-4 text-xs font-bold text-slate-500 uppercase tracking-widest pb-3 border-b border-slate-800 text-center mb-4">
                <span>Rank</span>
                <span className="text-left col-span-2">Team</span>
                <span className="text-yellow-500">Gold</span>
                <span className="text-slate-300">Silver</span>
                <span className="text-amber-600">Bronze</span>
                <span className="text-blue-400">Total Medals</span>
              </div>
              <div className="space-y-4">
                {displayTeams.map((d, idx) => (
                  <div key={d.code} className="grid grid-cols-7 gap-4 items-center text-center text-xl hover:bg-slate-800/20 py-2 rounded-xl transition-all duration-150">
                    <span className={`font-mono font-bold ${idx === 0 ? 'text-yellow-400 text-2xl' : idx === 1 ? 'text-slate-300 text-xl' : idx === 2 ? 'text-amber-600 text-xl' : 'text-slate-500'}`}>
                      {idx + 1}
                    </span>
                    <span className="text-left col-span-2">
                      <TeamPill code={d.code} name={d.name} logoUrl={d.logo_url} size="lg" />
                    </span>
                    <span className="font-extrabold text-yellow-400 font-mono">{d.gold ?? 0}</span>
                    <span className="font-extrabold text-slate-300 font-mono">{d.silver ?? 0}</span>
                    <span className="font-extrabold text-amber-600 font-mono">{d.bronze ?? 0}</span>
                    <span className="font-extrabold text-blue-400 font-mono">{d.medals ?? ((d.gold || 0) + (d.silver || 0) + (d.bronze || 0))}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {slide.id !== 'overall' && slide.id !== 'medals' && (
            <div className="w-full bg-slate-900/40 border border-slate-800/80 rounded-2xl p-6 backdrop-blur-sm max-w-2xl mx-auto">
              <div className="grid grid-cols-4 gap-4 text-xs font-bold text-slate-500 uppercase tracking-widest pb-3 border-b border-slate-800 text-center mb-4">
                <span>Rank</span>
                <span className="text-left col-span-2">Team</span>
                <span>{slide.sportName} Points</span>
              </div>
              <div className="space-y-4">
                {displayTeams.map((d, idx) => {
                  const pts = getSportPoints(d, { id: slide.sportId, name: slide.sportName });
                  return (
                    <div key={d.code} className="grid grid-cols-4 gap-4 items-center text-center text-xl hover:bg-slate-800/20 py-2 rounded-xl transition-all duration-150">
                      <span className={`font-mono font-bold ${idx === 0 ? 'text-yellow-400 text-2xl' : idx === 1 ? 'text-slate-300 text-xl' : idx === 2 ? 'text-amber-600 text-xl' : 'text-slate-500'}`}>
                        {idx + 1}
                      </span>
                      <span className="text-left col-span-2">
                        <TeamPill code={d.code} name={d.name} logoUrl={d.logo_url} size="lg" />
                      </span>
                      <span className="font-extrabold text-blue-400 font-mono text-2xl">{pts}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer controls guide */}
        <div className="flex justify-between items-center text-[10px] text-slate-500 border-t border-slate-800 pt-4 mt-8">
          <div className="flex gap-4">
            <span><strong>Space</strong>: Play/Pause</span>
            <span><strong>Arrows</strong>: Previous / Next</span>
            <span><strong>ESC</strong>: Exit</span>
          </div>
          <span>Slide {currentSlideIndex + 1} of {slides.length}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Projector Screen Overlay */}
      {renderProjectorMode()}

      <div className="k-card">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4 border-b border-gray-150 dark:border-gray-800 pb-3">
          <div>
            <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">
              Overall Championship Log — Combined Medal &amp; Points Standings
            </div>
            <div className="text-xs text-gray-400 space-y-0.5">
              <div>
                <span className="font-semibold text-gray-500 dark:text-gray-300">Individual:</span>{' '}
                {settings?.points_allocation
                  ? Object.entries(settings.points_allocation)
                    .filter(([, v]) => Number(v) > 0)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([k, v]) => {
                      const n = Number(k);
                      const lbl = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
                      return `${lbl}=${v}pts`;
                    })
                    .join(' · ')
                  : '1st=10 · 2nd=8 · 3rd=6 · 4th=5'}
              </div>
              {settings?.relay_points_allocation && Object.keys(settings.relay_points_allocation).length > 0 && (
                <div className="text-emerald-600 dark:text-emerald-400">
                  <span className="font-semibold">Relays:</span>{' '}
                  {Object.entries(settings.relay_points_allocation)
                    .filter(([, v]) => Number(v) > 0)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([k, v]) => {
                      const n = Number(k);
                      const lbl = n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
                      return `${lbl}=${v}pts`;
                    })
                    .join(' · ')}
                </div>
              )}
            </div>
          </div>
          <button
            onClick={() => {
              setIsProjectorMode(true);
              setCurrentSlideIndex(0);
              setIsPlaying(true);
            }}
            className="k-btn bg-blue-600 hover:bg-blue-700 text-white border-transparent flex items-center gap-1.5 shadow-sm text-xs font-semibold py-2 px-3.5 cursor-pointer"
          >
            <Maximize2 size={14} />
            <span>Projector Mode</span>
          </button>
        </div>

        <div className="overflow-x-auto pb-2">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-gray-150 dark:border-gray-800 text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                <th className="py-2.5 px-3 min-w-[180px]">Team</th>
                <th className="py-2.5 px-2 text-center text-yellow-600 dark:text-yellow-400">🥇 Gold</th>
                <th className="py-2.5 px-2 text-center text-gray-500 dark:text-gray-300">🥈 Silver</th>
                <th className="py-2.5 px-2 text-center text-amber-700 dark:text-amber-500">🥉 Bronze</th>
                <th className="py-2.5 px-2 text-center text-amber-800 dark:text-amber-300">Medals</th>
                {sports.map(s => (
                  <th key={s.id} className="py-2.5 px-3 text-center min-w-[110px] font-semibold text-gray-700 dark:text-gray-300">
                    {s.name}
                  </th>
                ))}
                <th className="py-2.5 px-3 text-center font-bold text-gray-900 dark:text-white w-20">Total Pts</th>
                <th className="py-2.5 px-3 w-16 text-center font-bold text-gray-700 dark:text-gray-300">Rank</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800/60 font-medium">
              {log?.map((d, i) => {
                const pct = Math.round((d.total / maxTotal) * 100);
                const barColor = i === 0 ? 'bg-green-500' : i === 1 ? 'bg-blue-500' : i === 2 ? 'bg-emerald-500' : 'bg-gray-400';
                const g = d.gold ?? 0;
                const s = d.silver ?? 0;
                const b = d.bronze ?? 0;
                const totalMedals = d.medals ?? (g + s + b);
                return (
                  <tr key={d.code} className="hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors">
                    <td className="py-3 px-3">
                      <TeamPill code={d.code} name={d.name} logoUrl={d.logo_url} />
                      <div className="h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full mt-1.5 max-w-[140px]">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                    <td className="py-3 px-2 text-center font-mono font-bold text-yellow-600 dark:text-yellow-400">{g}</td>
                    <td className="py-3 px-2 text-center font-mono font-bold text-gray-500 dark:text-gray-300">{s}</td>
                    <td className="py-3 px-2 text-center font-mono font-bold text-amber-700 dark:text-amber-500">{b}</td>
                    <td className="py-3 px-2 text-center font-mono font-extrabold text-amber-800 dark:text-amber-300">{totalMedals}</td>
                    {sports.map(sp => {
                      const pts = getSportPoints(d, sp);
                      return (
                        <td key={sp.id} className="py-3 px-3 text-center text-gray-700 dark:text-gray-300 font-mono">
                          {pts > 0 ? pts : '—'}
                        </td>
                      );
                    })}
                    <td className="py-3 px-3 text-center font-bold text-gray-900 dark:text-white text-base font-mono">
                      {d.total}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${i === 0 ? 'bg-yellow-400 text-yellow-900 shadow-xs' :
                          i === 1 ? 'bg-gray-300 text-gray-700 dark:bg-gray-600 dark:text-gray-100' :
                            i === 2 ? 'bg-amber-500 text-white' :
                              'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
                        }`}>
                        {i + 1}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="k-card">
          <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-3">Points Distribution</div>
          <div className="space-y-3">
            {log?.map((d, i) => {
              const pct = Math.round((d.total / maxTotal) * 100);
              return (
                <div key={d.code}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-medium">{d.name}</span>
                    <span className="text-gray-400">{d.total} pts</span>
                  </div>
                  <div className="h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full">
                    <div className="h-full rounded-full bg-gray-900 dark:bg-white" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="k-card">
          <div className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-3">Medal Breakdown (Gold + Silver + Bronze = Total)</div>
          <div className="space-y-2">
            {log?.map(d => {
              const g = d.gold ?? 0;
              const s = d.silver ?? 0;
              const b = d.bronze ?? 0;
              const totalMedals = d.medals ?? (g + s + b);
              return (
                <div key={d.code} className="flex items-center gap-2 text-sm">
                  <TeamPill code={d.code} name={d.name} logoUrl={d.logo_url} />
                  <span className="ml-auto flex items-center gap-3">
                    <span className="text-amber-600 font-semibold">{g}G</span>
                    <span className="text-gray-500 font-semibold">{s}S</span>
                    <span className="text-amber-800 font-semibold">{b}B</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-xs font-bold">
                      = {totalMedals}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
