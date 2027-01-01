import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { useMatch } from 'react-router-dom';
import {
  Box,
  IconButton,
  Tooltip,
  CircularProgress,
  useMediaQuery,
} from '@mui/material';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import { stone } from '../theme';
import HelpDeskChat, { robot } from './HelpDeskChat';
import { ForceLight } from '../ColorMode';
import { useAuth } from '../auth/AuthContext';
import useAnnouncements from './useAnnouncements';
import { UpdateBell, UpdateBubble } from './Announcements';

// Lazy-load Three.js 3D mascot component so the initial app bundle stays compact
const RobotMascot = lazy(() => import('./robot-3d/RobotMascot'));

// The robot wears a Santa hat from 1 December to 6 January.
function isChristmasSeason(date = new Date()) {
  const m = date.getMonth();
  return m === 11 || (m === 0 && date.getDate() <= 6);
}

export default function SystemRobot() {
  const { user, can } = useAuth();
  const enabled = can('helpdesk.view');
  return <Beebo key={`${user?.id}:${enabled}`} userId={user?.id} enabled={enabled} />;
}

function Beebo({ userId, enabled }) {
  const isCheckout = !!useMatch('/pos');
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const trigger = useRef(null);
  const [tab, setTab] = useState('chat');
  const [focusId, setFocusId] = useState(null);
  // Robot animation controller ref
  const robotControlRef = useRef({
    pose: 'idle',
    move: 0,
    face: 0,
    jumpReq: false,
    fly: 0,
    flyDir: 1,
    roll: 0,
    waddle: 0,
    jetpack: 0,
    thrust: 0,
    hidden: false,
  });

  // State: whether the robot is ducking underground
  const [savedMinimized, setSavedMinimized] = useState(() => {
    try {
      return localStorage.getItem('aureon_robot_minimized') === 'true';
    } catch {
      return false;
    }
  });

  // Each POS visit starts underground without changing the preference on other pages.
  const [posExpanded, setPosExpanded] = useState(false);
  const minimized = isCheckout ? !posExpanded : savedMinimized;

  // Help desk chat opened by clicking the robot
  const [chatOpen, setChatOpen] = useState(false);
  useEffect(() => {
    setPosExpanded(false);
    setChatOpen(false);
  }, [isCheckout]);

  const [hintSeen, setHintSeen] = useState(() => {
    try {
      return localStorage.getItem('aureon_helpdesk_hint_seen') === 'true';
    } catch {
      return false;
    }
  });

  const openChat = (value) => {
    setChatOpen(value);
    if (value && !hintSeen) {
      setHintSeen(true);
      try {
        localStorage.setItem('aureon_helpdesk_hint_seen', 'true');
      } catch {}
    }
  };

  // The chat drives the robot: wave hello, jump for joy when a request is sent.
  const poseTimer = useRef(null);
  useEffect(() => () => clearTimeout(poseTimer.current), []);
  const handleRobot = useCallback((action) => {
    const ctl = robotControlRef.current;
    if (!ctl || reduced) return;
    if (action === 'jump' || action === 'arrival') ctl.jumpReq = true;
    if (action === 'jump' || (action !== 'arrival' && ctl.pose === 'hi')) return;
    clearTimeout(poseTimer.current);
    ctl.pose = action === 'reminder' ? 'bye' : 'hi';
    poseTimer.current = setTimeout(() => { ctl.pose = 'idle'; }, action === 'arrival' ? 2600 : 1600);
  }, [reduced]);

  const updates = useAnnouncements(userId, enabled, handleRobot);
  const hasUpdates = updates.count > 0;
  useEffect(() => {
    if (!hasUpdates || chatOpen || minimized || reduced) return;
    const timer = setInterval(() => handleRobot('reminder'), 90_000);
    return () => clearInterval(timer);
  }, [hasUpdates, chatOpen, minimized, reduced, handleRobot]);

  // Toggle ducking underground / popping up
  const handleToggleMinimize = (e) => {
    if (e) e.stopPropagation();
    const next = !minimized;
    if (isCheckout) {
      setPosExpanded(!next);
    } else {
      setSavedMinimized(next);
      try {
        localStorage.setItem('aureon_robot_minimized', String(next));
      } catch {}
    }
    if (next) setChatOpen(false);
    if (robotControlRef.current) {
      robotControlRef.current.hidden = false;
      if (!next) robotControlRef.current.jumpReq = true;
    }
  };

  const showUpdates = item => {
    if (minimized) handleToggleMinimize();
    setTab('updates');
    setFocusId(item?.id ?? null);
    if (item) updates.expand(item);
    openChat(true);
  };
  const closeChat = () => {
    openChat(false);
    trigger.current?.focus();
  };

  return (
    <ForceLight
      sx={{
        position: 'fixed',
        bottom: 0,
        right: { xs: 12, sm: 24 },
        zIndex: 1150, // Above normal content, below MUI dialogs (1300)
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        pointerEvents: 'none', // Transparent wrapper so it doesn't block clicks outside
      }}
    >
      <HelpDeskChat open={chatOpen} onClose={closeChat} onRobot={handleRobot}
        tab={tab} onTab={value => { setFocusId(null); setTab(value); }} updates={updates} focusId={focusId} />
      <UpdateBubble updates={updates} visible={!chatOpen && !minimized}
        onRead={() => showUpdates(updates.latest)}
        onDismiss={() => { updates.dismiss(); trigger.current?.focus(); }} />

      {/* "Need help?" bubble until the user has opened the chat once */}
      {!minimized && !chatOpen && !hintSeen && !hasUpdates && (
        <Box
          onClick={() => openChat(true)}
          sx={{
            pointerEvents: 'auto',
            cursor: 'pointer',
            mr: { xs: 1, sm: 2 },
            mb: -0.5,
            px: 1.25,
            py: 0.6,
            borderRadius: 2,
            bgcolor: robot.body,
            border: `1px solid ${robot.emerald}`,
            boxShadow: '0 4px 14px rgba(0,0,0,.08)',
            fontSize: 12.5,
            fontWeight: 600,
            color: robot.teal,
            position: 'relative',
            '&::after': {
              content: '""', position: 'absolute', bottom: -6, right: 28, width: 10, height: 10,
              bgcolor: '#fff', borderRight: `1px solid ${robot.emerald}`, borderBottom: `1px solid ${robot.emerald}`,
              transform: 'rotate(45deg)',
            },
          }}
        >
          Need help? Ask me! 💬
        </Box>
      )}
      {/* 3D Robot Mascot (Full view or peeking from underground) */}
      <Box
        sx={{
          pointerEvents: 'auto',
          position: 'relative',
          width: { xs: 110, sm: 135 },
          transform: minimized ? 'translateY(60%)' : 'translateY(-6px)',
          transition: reduced ? 'none' : 'transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)',
          background: hasUpdates ? 'radial-gradient(ellipse, #a78bfa80, transparent 70%)' : undefined,
          cursor: minimized ? 'pointer' : 'default',
          '&:hover': minimized
            ? {
                transform: 'translateY(52%)', // Peek a little higher on hover when underground
              }
            : {
                transform: 'translateY(-8px)',
              },
        }}
      >
        {hasUpdates && <UpdateBell count={updates.count} onClick={() => showUpdates()} />}
        {/* Top Control Bar: Minimize button (Only visible when fully surfaced) */}
        <Box
          sx={{
            position: 'absolute',
            top: 4,
            right: 6,
            zIndex: 10,
            opacity: minimized ? 0 : 0.65,
            pointerEvents: minimized ? 'none' : 'auto',
            transition: 'opacity 0.25s ease',
            '&:hover': { opacity: 1 },
          }}
        >
          <Tooltip title="Hide underground" placement="top">
            <IconButton
              size="small"
              onClick={handleToggleMinimize}
              sx={{
                width: 24,
                height: 24,
                bgcolor: 'rgba(255,255,255,0.85)',
                backdropFilter: 'blur(4px)',
                border: `1px solid ${stone[200]}`,
                p: 0,
                '&:hover': { bgcolor: '#fff' },
              }}
              tabIndex={minimized ? -1 : 0}
              aria-label="Hide robot underground"
            >
              <KeyboardArrowDownRoundedIcon sx={{ fontSize: 16, color: stone[600] }} />
            </IconButton>
          </Tooltip>
        </Box>

        {/* 3D Robot Three.js Mascot */}
        <Tooltip
          title={minimized ? 'Click to pop up! 🤖' : chatOpen ? 'Close help desk' : 'Need help? Click me 💬'}
          placement="left"
          arrow
        >
          <Box
            ref={trigger}
            role="button"
            tabIndex={0}
            aria-expanded={chatOpen}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.currentTarget.click();
              }
            }}
            onClick={() => {
              if (minimized) {
                // Clicking while peeking underground pops him up with a celebratory jump!
                handleToggleMinimize();
              } else {
                setTab('chat');
                setFocusId(null);
                openChat(!chatOpen);
              }
            }}
            sx={{
              cursor: 'pointer',
              display: 'block',
              width: '100%',
            }}
          >
            <Suspense
              fallback={
                <Box
                  sx={{
                    width: '100%',
                    aspectRatio: '1 / 1.08',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CircularProgress size={24} sx={{ color: '#22e06b' }} />
                </Box>
              }
            >
              <RobotMascot
                size={135}
                interactive={true}
                shadow={true}
                autoWave={true}
                santaHat={isChristmasSeason()}
                control={robotControlRef}
                style={{ width: '100%', height: 'auto' }}
              />
            </Suspense>
          </Box>
        </Tooltip>
      </Box>
    </ForceLight>
  );
}
