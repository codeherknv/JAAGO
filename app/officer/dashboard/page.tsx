'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import {
  Wrench,
  Camera,
  MapPin,
  RefreshCw,
  Navigation,
  AlertCircle,
  ExternalLink,
  ChevronRight,
  X,
  Upload,
  Pencil,
  Trash2,
  Loader2,
  AlertTriangle,
  Lock,
  CheckCircle2,
  ClipboardList,
  Clock,
} from 'lucide-react';
import { calculateHaversineDistance, calculateAllowedResolutionRadius } from '@/lib/geo';
import { uploadToCloudinary } from '@/lib/cloudinaryClient';
import { useTranslation } from '@/lib/i18n';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';

// Dynamic import of Leaflet map
const CivicLeafletMap = dynamic(() => import('@/components/CivicLeafletMap'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full bg-kerb flex flex-col items-center justify-center text-asphalt-muted">
      <div className="w-8 h-8 border-2 border-asphalt border-t-marking-yellow rounded-full animate-spin mb-2" />
      <span className="font-heading font-semibold text-xs">Loading GIS map...</span>
    </div>
  ),
});

export default function OfficerDashboardPage() {
  const { data: session, status: authStatus } = useSession();
  const { t } = useTranslation();

  const userRole = session?.user?.role;
  const isOfficer = userRole === 'officer';
  const isAdmin = userRole === 'admin';
  const officerAssignedWardId = session?.user?.assignedWardId ? String(session.user.assignedWardId) : '';

  const [complaints, setComplaints] = useState<any[]>([]);
  const [wards, setWards] = useState<any[]>([]);
  const [selectedWardId, setSelectedWardId] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [statusView, setStatusView] = useState<'all' | 'assigned' | 'in_progress' | 'resolved_by_me'>('all');
  const [loading, setLoading] = useState(true);
  const [selectedComplaint, setSelectedComplaint] = useState<any | null>(null);

  // Resolution Sheet State
  const [resolvingComplaint, setResolvingComplaint] = useState<any | null>(null);
  const [officerGPS, setOfficerGPS] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [resolutionRemarks, setResolutionRemarks] = useState('');
  const [resolutionPreview, setResolutionPreview] = useState<string | null>(null);
  const [resolutionFile, setResolutionFile] = useState<File | null>(null);
  const [submittingResolution, setSubmittingResolution] = useState(false);
  const [resolutionError, setResolutionError] = useState<string | null>(null);

  // Camera stream state
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Edit & Delete modal states
  const [editingComplaint, setEditingComplaint] = useState<any | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Roads');
  const [editDescription, setEditDescription] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [deletingComplaint, setDeletingComplaint] = useState<any | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleOpenEditModal = (c: any) => {
    setEditingComplaint(c);
    setEditTitle(c.title || '');
    setEditCategory(c.category || 'Roads');
    setEditDescription(c.description || '');
    setEditAddress(c.address || '');
    setActionError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingComplaint) return;
    setSubmittingAction(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${editingComplaint._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          category: editCategory,
          description: editDescription.trim(),
          address: editAddress.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update complaint');

      setComplaints((prev) =>
        prev.map((item) => (item._id === editingComplaint._id ? { ...item, ...data.complaint } : item))
      );
      setEditingComplaint(null);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingComplaint) return;
    setSubmittingAction(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${deletingComplaint._id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete complaint');

      setComplaints((prev) => prev.filter((item) => item._id !== deletingComplaint._id));
      if (selectedComplaint?._id === deletingComplaint._id) {
        setSelectedComplaint(null);
      }
      setDeletingComplaint(null);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setSubmittingAction(false);
    }
  };

  // Initialize selected ward from session (strictly locked for officers)
  useEffect(() => {
    if (officerAssignedWardId) {
      setSelectedWardId(officerAssignedWardId);
    }
  }, [officerAssignedWardId]);

  const loadData = useCallback(async () => {
    if (authStatus === 'loading') {
      return;
    }

    if (authStatus !== 'authenticated' || (!isOfficer && !isAdmin)) {
      setComplaints([]);
      setWards([]);
      setLoading(false);
      return;
    }

    if (isOfficer && !officerAssignedWardId) {
      setComplaints([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const effectiveWard = isOfficer ? officerAssignedWardId : selectedWardId;
      let url = '/api/complaints?limit=100';
      if (effectiveWard) {
        url += `&wardId=${encodeURIComponent(effectiveWard)}`;
      }
      if (selectedCategory !== 'all') {
        url += `&category=${encodeURIComponent(selectedCategory)}`;
      }

      const [res, wardsRes] = await Promise.all([
        fetch(url),
        fetch('/api/wards'),
      ]);

      const data = await res.json();
      const validComplaints = (data.complaints || []).filter((c: any) => {
        const wardRef = c.wardId && (c.wardId._id || (typeof c.wardId === 'string' ? c.wardId : null));
        if (!wardRef) return false;
        if (isOfficer && officerAssignedWardId) {
          return String(wardRef) === officerAssignedWardId;
        }
        return true;
      });
      setComplaints(validComplaints);

      if (wardsRes.ok) {
        const wardsData = await wardsRes.json();
        setWards(wardsData.wards || []);
      }
    } catch (err) {
      console.error('Failed to load officer data:', err);
    } finally {
      setLoading(false);
    }
  }, [authStatus, isOfficer, isAdmin, officerAssignedWardId, selectedWardId, selectedCategory]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle Status change: Pending -> In Progress
  const handleStartWork = async (complaintId: string) => {
    try {
      const res = await fetch(`/api/complaints/${complaintId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'In Progress',
          remarks: 'Field engineer assigned and work initiated on site.',
        }),
      });
      if (res.ok) {
        loadData();
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to update status');
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  // Clean up media tracks on unmount
  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  // Start Camera Stream
  const startCamera = async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setIsCameraActive(true);
    } catch (err: any) {
      setCameraError(
        'Camera permission was denied or unavailable. Please use the button below to upload a photo from your device.'
      );
      setIsCameraActive(false);
    }
  };

  // Stop Camera Stream
  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsCameraActive(false);
  };

  // Capture Photo from Camera Stream
  const capturePhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUri = canvas.toDataURL('image/jpeg', 0.85);
      setResolutionPreview(dataUri);
      stopCamera();
    }
  };

  // Capture Officer Field GPS
  const handleCaptureOfficerGPS = () => {
    if (!navigator.geolocation) {
      alert('Geolocation not supported by your browser');
      return;
    }
    setGpsLoading(true);
    setResolutionError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOfficerGPS({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        });
        setGpsLoading(false);
      },
      (err) => {
        alert(`GPS acquisition failed: ${err.message}. You can use the "Simulate On-Site" button for desktop testing.`);
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // Simulate on-site coordinates for desktop testing
  const handleSimulateOnSite = () => {
    if (!resolvingComplaint) return;
    const [cLng, cLat] = resolvingComplaint.location.coordinates;
    const jitterLat = cLat + 0.00007; // ~8m away
    const jitterLng = cLng + 0.00007;
    setResolutionError(null);
    setOfficerGPS({
      lat: jitterLat,
      lng: jitterLng,
      accuracy: 6,
    });
  };

  // Handle Photo selection from desktop file input
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setResolutionFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setResolutionPreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  // Submit Resolution
  const handleSubmitResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    setResolutionError(null);

    if (!officerGPS) {
      setResolutionError('Officer GPS coordinates are strictly required to verify physical presence.');
      return;
    }
    if (officerGPS.accuracy > 50) {
      setResolutionError(
        `GPS accuracy is too degraded (±${officerGPS.accuracy}m). Field resolution requires accuracy within 50m. Step outdoors or click "Simulate On-Site" for classroom/desktop demo.`
      );
      return;
    }
    if (!resolutionPreview) {
      setResolutionError('Photographic proof of completed work is required.');
      return;
    }

    const trimmedRemarks = resolutionRemarks.trim();
    if (trimmedRemarks.length > 0 && trimmedRemarks.length < 3) {
      setResolutionError('Resolution remarks must be at least 3 characters (or leave blank for default).');
      return;
    }

    setSubmittingResolution(true);
    try {
      let finalImageUrl = resolutionPreview;
      if (resolutionFile) {
        finalImageUrl = await uploadToCloudinary(resolutionFile);
      }

      const res = await fetch(`/api/complaints/${resolvingComplaint._id}/resolve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: officerGPS.lat,
          lng: officerGPS.lng,
          accuracy: officerGPS.accuracy,
          resolutionImageUrl: finalImageUrl,
          remarks: trimmedRemarks || 'Field work executed and inspected on site.',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Resolution verification rejected');
      }

      setResolvingComplaint(null);
      setResolutionPreview(null);
      setResolutionFile(null);
      setOfficerGPS(null);
      setResolutionRemarks('');
      stopCamera();
      loadData();
    } catch (err: any) {
      setResolutionError(err.message || 'Verification rejected');
    } finally {
      setSubmittingResolution(false);
    }
  };

  // Distance calculation helper
  const getGpsDistanceReadout = () => {
    if (!officerGPS || !resolvingComplaint) return null;
    const [cLng, cLat] = resolvingComplaint.location.coordinates;
    const dist = Math.round(
      calculateHaversineDistance(officerGPS.lat, officerGPS.lng, cLat, cLng)
    );
    const maxAllowed = calculateAllowedResolutionRadius(officerGPS.accuracy);
    const hasGoodAccuracy = officerGPS.accuracy <= 50;
    const isNearby = dist <= maxAllowed;
    const isVerified = isNearby && hasGoodAccuracy;

    return {
      dist,
      accuracy: officerGPS.accuracy,
      maxAllowed,
      isNearby,
      hasGoodAccuracy,
      isVerified,
    };
  };

  const gpsReadout = getGpsDistanceReadout();

  const getDaysOpen = (createdAt: string) => {
    const hours = Math.round((Date.now() - new Date(createdAt).getTime()) / (3600 * 1000));
    if (hours < 24) return `${hours}h open`;
    const days = Math.floor(hours / 24);
    return `${days}d open`;
  };

  const getPriorityExplanation = (c: any) => {
    const parts: string[] = [];
    const supporters = c.upvotesCount || 1;
    const reopens = c.reopenCount || 0;
    const hours = Math.round((Date.now() - new Date(c.createdAt).getTime()) / (3600 * 1000));
    const days = Math.floor(hours / 24);

    if (supporters > 1) {
      parts.push(`${supporters} supporters`);
    }
    if (days >= 1) {
      parts.push(`open ${days}d`);
    } else if (hours >= 1) {
      parts.push(`open ${hours}h`);
    }
    if (c.category) {
      parts.push(`${c.category} SLA`);
    }
    if (reopens > 0) {
      parts.push(`contested ${reopens}x`);
    }

    if (parts.length === 0) {
      return 'Standard priority';
    }

    return `High priority: ${parts.join(', ')}`;
  };

  if (authStatus === 'loading') {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-kerb flex flex-col items-center justify-center p-6">
        <Loader2 className="w-8 h-8 animate-spin text-signboard-blue mb-3" />
        <p className="font-heading font-semibold text-sm text-asphalt-muted">
          Verifying field officer credentials...
        </p>
      </div>
    );
  }

  if (authStatus !== 'authenticated' || (!isOfficer && !isAdmin)) {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-kerb flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-border rounded-control p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-plate bg-alert-red/10 text-alert-red flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-heading font-black text-xl text-asphalt">
            {authStatus === 'authenticated' ? 'Officer Access Required' : 'Officer Sign In Required'}
          </h1>
          <p className="text-xs text-asphalt-muted leading-relaxed">
            {authStatus === 'authenticated'
              ? 'This field operations console is restricted to ward officers and administrators.'
              : 'Sign in with an assigned ward officer account to view and resolve civic complaints in your ward.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {authStatus === 'authenticated' ? (
              <Link href="/explore">
                <Button variant="primary" size="sm">Go to Explore</Button>
              </Link>
            ) : (
              <Link href="/login?callbackUrl=/officer/dashboard">
                <Button variant="primary" size="sm">Sign In</Button>
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isOfficer && !officerAssignedWardId) {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-kerb flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-border rounded-control p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-plate bg-marking-yellow/25 text-asphalt flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-heading font-black text-xl text-asphalt">No Ward Assigned</h1>
          <p className="text-xs text-asphalt-muted leading-relaxed">
            Your officer account does not have an assigned ward yet. Ask an administrator to assign your ward jurisdiction before managing complaints.
          </p>
        </div>
      </div>
    );
  }

  const effectiveWardId = isOfficer ? officerAssignedWardId : selectedWardId;
  const assignedWard = wards.find((w) => String(w._id) === String(effectiveWardId));
  const visibleWards = isOfficer && officerAssignedWardId
    ? wards.filter((w) => String(w._id) === officerAssignedWardId)
    : wards;

  const isResolvedStatus = (s: string) =>
    s === 'Pending Verification' || String(s).startsWith('Resolved');

  const isResolvedByMe = (c: any) => {
    const uid = session?.user?.id ? String(session.user.id) : '';
    if (!uid) return false;
    if (Array.isArray(c.statusHistory) && c.statusHistory.length > 0) {
      return c.statusHistory.some(
        (ev: any) =>
          String(ev.actorId?._id || ev.actorId || '') === uid &&
          isResolvedStatus(String(ev.status || ''))
      );
    }
    return false;
  };

  const isAssignedQueue = (c: any) =>
    c.status === 'Pending' ||
    c.status === 'In Progress' ||
    c.status === 'Reopened - Escalated';

  const wardTotalCount = complaints.length;
  const assignedQueueCount = complaints.filter(isAssignedQueue).length;
  const inProgressCount = complaints.filter((c) => c.status === 'In Progress').length;
  const resolvedByMeCount = complaints.filter(isResolvedByMe).length;
  const wardResolvedCount = complaints.filter((c) => isResolvedStatus(String(c.status || ''))).length;

  const filteredComplaints = complaints.filter((c) => {
    if (statusView === 'assigned') return isAssignedQueue(c);
    if (statusView === 'in_progress') return c.status === 'In Progress';
    if (statusView === 'resolved_by_me') return isResolvedByMe(c);
    return true;
  });

  return (
    <div className="w-full bg-kerb min-h-[calc(100vh-64px)] pb-20 md:pb-8">
      {/* Top Header Plate */}
      <div className="bg-white border-b border-border py-4 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="px-2 py-0.5 rounded-plate bg-signboard-blue text-white text-[11px] font-heading font-bold">
                Field Operations
              </span>
              <span className="text-xs text-asphalt-muted font-sans">
                {session?.user?.name || 'Field Officer'} &bull;{' '}
                {assignedWard
                  ? `${assignedWard.name} (${assignedWard.code})`
                  : isAdmin
                  ? 'All Wards (Admin Preview)'
                  : 'Assigned Ward'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-heading font-black text-asphalt">
              {isOfficer ? 'My Ward Queue & Accountability' : 'Officer Priority Queue'}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && (
              <select
                value={selectedWardId}
                onChange={(e) => setSelectedWardId(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-heading font-semibold bg-kerb border border-border rounded-plate text-asphalt"
              >
                <option value="">All Wards</option>
                {wards.map((w) => (
                  <option key={w._id} value={w._id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            )}

            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-heading font-semibold bg-kerb border border-border rounded-plate text-asphalt"
            >
              <option value="all">All Categories</option>
              <option value="Roads">Roads</option>
              <option value="Sanitation">Sanitation</option>
              <option value="Streetlights">Streetlights</option>
              <option value="Water Supply & Drainage">Water & Drainage</option>
              <option value="Others">Others</option>
            </select>

            <Button variant="secondary" size="sm" onClick={loadData} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </div>
      </div>

      {/* Ward Summary Metrics & Queue Filters */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setStatusView('all')}
            className={`text-left bg-white border rounded-control p-3.5 transition-colors ${
              statusView === 'all' ? 'border-asphalt ring-1 ring-asphalt' : 'border-border hover:border-asphalt-muted'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-heading font-bold uppercase tracking-wider text-asphalt-muted">
              <span>My Ward Problems</span>
              <MapPin className="w-3.5 h-3.5 text-signboard-blue" />
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-asphalt">{wardTotalCount}</div>
            <div className="text-[11px] text-asphalt-muted mt-0.5">
              {assignedWard ? assignedWard.name : 'Assigned jurisdiction'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusView('assigned')}
            className={`text-left bg-white border rounded-control p-3.5 transition-colors ${
              statusView === 'assigned' ? 'border-asphalt ring-1 ring-asphalt' : 'border-border hover:border-asphalt-muted'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-heading font-bold uppercase tracking-wider text-asphalt-muted">
              <span>Assigned To Me</span>
              <ClipboardList className="w-3.5 h-3.5 text-asphalt" />
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-asphalt">{assignedQueueCount}</div>
            <div className="text-[11px] text-asphalt-muted mt-0.5">Active open &amp; escalated</div>
          </button>

          <button
            type="button"
            onClick={() => setStatusView('in_progress')}
            className={`text-left bg-white border rounded-control p-3.5 transition-colors ${
              statusView === 'in_progress' ? 'border-asphalt ring-1 ring-asphalt' : 'border-border hover:border-asphalt-muted'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-heading font-bold uppercase tracking-wider text-asphalt-muted">
              <span>In Progress</span>
              <Clock className="w-3.5 h-3.5 text-signboard-blue" />
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-signboard-blue">{inProgressCount}</div>
            <div className="text-[11px] text-asphalt-muted mt-0.5">Currently under field work</div>
          </button>

          <button
            type="button"
            onClick={() => setStatusView('resolved_by_me')}
            className={`text-left bg-white border rounded-control p-3.5 transition-colors ${
              statusView === 'resolved_by_me' ? 'border-fixed-green ring-1 ring-fixed-green' : 'border-border hover:border-asphalt-muted'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-heading font-bold uppercase tracking-wider text-asphalt-muted">
              <span>Resolved By Me</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-fixed-green" />
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-fixed-green">{resolvedByMeCount}</div>
            <div className="text-[11px] text-asphalt-muted mt-0.5">
              {wardResolvedCount} total resolved in ward
            </div>
          </button>
        </div>
      </div>

      {/* Main Responsive Grid: Desktop Left List + Right Map; Mobile Stacked */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Priority List (7 Cols on LG) */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-asphalt-muted font-heading font-semibold">
              <span>
                {filteredComplaints.length} {filteredComplaints.length === 1 ? 'complaint' : 'complaints'} shown
                {statusView === 'assigned'
                  ? ' (assigned open queue)'
                  : statusView === 'in_progress'
                  ? ' (in progress)'
                  : statusView === 'resolved_by_me'
                  ? ' (resolved by you)'
                  : ' in ward'}
              </span>
              <div className="flex items-center gap-1.5">
                {(['all', 'assigned', 'in_progress', 'resolved_by_me'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusView(tab)}
                    className={`px-2 py-0.5 rounded-plate border text-[11px] transition-colors ${
                      statusView === tab
                        ? 'bg-asphalt text-white border-asphalt'
                        : 'bg-white text-asphalt border-border hover:bg-kerb'
                    }`}
                  >
                    {tab === 'all'
                      ? 'All Ward'
                      : tab === 'assigned'
                      ? 'Assigned Queue'
                      : tab === 'in_progress'
                      ? 'In Progress'
                      : 'Resolved by Me'}
                  </button>
                ))}
              </div>
            </div>

            {filteredComplaints.length === 0 ? (
              <EmptyState
                title={
                  statusView === 'resolved_by_me'
                    ? 'No complaints resolved by you yet'
                    : statusView === 'assigned'
                    ? 'No active complaints in queue'
                    : 'No complaints found in ward'
                }
                description={
                  statusView === 'resolved_by_me'
                    ? 'Complaints you resolve with field verification will appear here.'
                    : 'All reported civic issues in this ward view have been resolved or routed.'
                }
              />
            ) : (
              <div className="bg-white border border-border rounded-control divide-y divide-border overflow-hidden">
                {filteredComplaints.map((c) => {
                  const isPending = c.status === 'Pending';
                  const isInProgress = c.status === 'In Progress';
                  const isResolvable = isPending || isInProgress;

                  return (
                    <div
                      key={c._id}
                      className={`p-4 transition hover:bg-kerb/40 ${
                        selectedComplaint?._id === c._id ? 'bg-marking-yellow/10' : ''
                      }`}
                      onClick={() => setSelectedComplaint(c)}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={c.status} />
                            <span className="px-1.5 py-0.5 rounded-plate bg-kerb text-[11px] font-heading font-semibold text-asphalt border border-border">
                              {c.category}
                            </span>
                            <span
                              title={`Priority score: ${c.priorityScore ? c.priorityScore.toFixed(1) : '10.0'}`}
                              className="text-[11px] font-sans font-medium text-signboard-blue bg-signboard-blue/10 px-2 py-0.5 rounded-plate border border-signboard-blue/20 cursor-help"
                            >
                              {getPriorityExplanation(c)}
                            </span>
                            <span className="text-[11px] text-asphalt-muted">
                              {getDaysOpen(c.createdAt)}
                            </span>
                          </div>

                          <h3 className="font-heading font-bold text-sm text-asphalt pt-0.5">
                            {c.title}
                          </h3>
                          <p className="text-xs text-asphalt-muted line-clamp-1 font-sans">
                            {c.address || c.wardId?.name}
                          </p>
                        </div>

                        {/* Action buttons */}
                        <div className="shrink-0 flex flex-col gap-1.5 items-end">
                          {isPending && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleStartWork(c._id);
                              }}
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>Start Work</span>
                            </Button>
                          )}

                          {isInProgress && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setResolvingComplaint(c);
                                setOfficerGPS(null);
                                setResolutionPreview(null);
                                setResolutionFile(null);
                                setResolutionRemarks('');
                                setResolutionError(null);
                              }}
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>Resolve</span>
                            </Button>
                          )}

                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenEditModal(c);
                              }}
                              className="text-[11px] font-heading font-semibold text-asphalt-muted hover:text-asphalt flex items-center gap-0.5 transition-colors"
                              title="Edit Complaint"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeletingComplaint(c);
                                setActionError(null);
                              }}
                              className="text-[11px] font-heading font-semibold text-alert-red hover:underline flex items-center gap-0.5 transition-colors"
                              title="Delete Complaint"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                            <Link
                              href={`/complaints/${c._id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-[11px] font-heading font-semibold text-signboard-blue hover:underline flex items-center gap-0.5"
                            >
                              <span>Details</span>
                              <ChevronRight className="w-3 h-3" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Column: GIS Ward Map (5 Cols on LG, sticky desktop) */}
          <div className="lg:col-span-5 sticky top-20">
            <div className="bg-white border border-border rounded-control p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-heading font-bold text-asphalt">
                <span>Jurisdiction Map</span>
                <span className="text-[11px] font-normal text-asphalt-muted">
                  Tap marker to select ticket
                </span>
              </div>
              <div className="h-[420px] rounded-control overflow-hidden border border-border">
                <CivicLeafletMap
                  complaints={filteredComplaints}
                  wards={visibleWards}
                  selectedCategory={selectedCategory}
                  selectedWardId={effectiveWardId}
                  onSelectComplaint={(c) => setSelectedComplaint(c)}
                  selectedComplaintId={selectedComplaint?._id}
                  heightClass="h-full"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Resolution Bottom Sheet Flow */}
      <BottomSheet
        isOpen={Boolean(resolvingComplaint)}
        onClose={() => {
          stopCamera();
          setResolvingComplaint(null);
        }}
        title="Field Resolution Verification"
      >
        {resolvingComplaint && (
          <form onSubmit={handleSubmitResolution} className="space-y-4">
            <div>
              <span className="text-xs font-heading font-semibold text-asphalt-muted">
                Resolving complaint:
              </span>
              <h4 className="font-heading font-bold text-sm text-asphalt">
                {resolvingComplaint.title}
              </h4>
              <p className="text-xs text-asphalt-muted">{resolvingComplaint.address}</p>
            </div>

            {/* GPS Physical Presence Readout */}
            <div className="p-3 bg-kerb rounded-control border border-border space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-heading font-bold text-xs text-asphalt flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-signboard-blue" />
                  <span>On-site GPS Verification</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleCaptureOfficerGPS}
                    disabled={gpsLoading}
                  >
                    <Navigation className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
                    <span>Get GPS</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleSimulateOnSite}
                    title="Set simulated on-site coordinates (~8m away, ±6m accuracy) for desktop/classroom demonstration"
                  >
                    <MapPin className="w-3.5 h-3.5 text-signboard-blue" />
                    <span>Simulate On-Site</span>
                  </Button>
                </div>
              </div>

              {gpsReadout ? (
                <div
                  className={`p-2 rounded-plate text-xs font-sans border ${
                    gpsReadout.isVerified
                      ? 'bg-fixed-green/10 border-fixed-green/30 text-fixed-green font-semibold'
                      : 'bg-alert-red/10 border-alert-red/30 text-alert-red font-semibold'
                  }`}
                >
                  <p>
                    You&apos;re {gpsReadout.dist} m from the site (accuracy: &plusmn;{gpsReadout.accuracy} m)
                  </p>
                  <p className="text-[11px] font-normal mt-0.5">
                    {gpsReadout.isVerified
                      ? `Location verified on site. Allowed radius: ${gpsReadout.maxAllowed} m.`
                      : !gpsReadout.hasGoodAccuracy
                      ? `GPS signal accuracy is ±${gpsReadout.accuracy} m (requires ≤ 50 m). Step outdoors or click "Simulate On-Site" for classroom demo.`
                      : `You must be within ${gpsReadout.maxAllowed} m of the problem (or click "Simulate On-Site" for demo).`}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-asphalt-muted">
                  Lock your live GPS outdoors, or use &quot;Simulate On-Site&quot; for indoor/classroom demo.
                </p>
              )}
            </div>

            {/* Live Camera Stream with Desktop File Fallback */}
            <div className="space-y-2">
              <label className="block text-xs font-heading font-bold text-asphalt">
                Resolution Photograph Proof
              </label>

              {resolutionPreview ? (
                <div className="relative aspect-video rounded-control overflow-hidden border border-border bg-kerb">
                  <Image
                    src={resolutionPreview}
                    alt="Resolution preview"
                    fill
                    sizes="400px"
                    className="object-cover"
                    unoptimized={resolutionPreview.startsWith('data:') || resolutionPreview.startsWith('blob:')}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setResolutionPreview(null);
                      setResolutionFile(null);
                    }}
                    className="absolute top-2 right-2 p-1.5 bg-asphalt/80 text-white rounded-full hover:bg-asphalt"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : isCameraActive ? (
                <div className="relative aspect-video bg-black rounded-control overflow-hidden">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute bottom-3 inset-x-0 flex justify-center gap-3">
                    <Button type="button" variant="primary" size="sm" onClick={capturePhoto}>
                      Capture Photo
                    </Button>
                    <Button type="button" variant="secondary" size="sm" onClick={stopCamera}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={startCamera}
                    className="flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Live Camera</span>
                  </Button>

                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Photo</span>
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </div>
              )}
              {cameraError && (
                <p className="text-xs text-alert-red">{cameraError}</p>
              )}
            </div>

            {/* Resolution Remarks */}
            <div>
              <label className="block text-xs font-heading font-bold text-asphalt mb-1">
                Resolution Remarks
              </label>
              <textarea
                value={resolutionRemarks}
                onChange={(e) => setResolutionRemarks(e.target.value)}
                rows={2}
                placeholder="Describe repairs executed on site..."
                className="w-full px-3 py-2 text-xs font-sans rounded-control border border-border bg-white text-asphalt focus:outline-none focus:ring-1 focus:ring-signboard-blue"
              />
            </div>

            {resolutionError && (
              <div className="p-2 rounded-plate bg-alert-red/10 border border-alert-red/30 text-xs text-alert-red flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{resolutionError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  stopCamera();
                  setResolvingComplaint(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={submittingResolution || !officerGPS || !resolutionPreview || !gpsReadout?.isVerified}
              >
                {submittingResolution ? 'Submitting...' : 'Confirm Resolution'}
              </Button>
            </div>
          </form>
        )}
      </BottomSheet>

      {/* Edit Complaint Modal */}
      <Modal
        isOpen={Boolean(editingComplaint)}
        onClose={() => {
          if (!submittingAction) {
            setEditingComplaint(null);
            setActionError(null);
          }
        }}
        title="Edit Complaint Details"
        maxWidth="max-w-lg"
      >
        {editingComplaint && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {actionError && (
              <div className="p-2.5 rounded-plate bg-alert-light border border-alert-red/30 text-xs text-alert-red flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-heading font-bold text-asphalt mb-1">
                Title <span className="text-alert-red">*</span>
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={150}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="Brief summary of the issue"
                className="w-full px-3 py-2 text-xs font-sans rounded-control border border-border bg-white text-asphalt focus:outline-none focus:ring-1 focus:ring-signboard-blue"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-heading font-bold text-asphalt mb-1">
                  Category <span className="text-alert-red">*</span>
                </label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-heading font-semibold rounded-control border border-border bg-white text-asphalt focus:outline-none focus:ring-1 focus:ring-signboard-blue"
                >
                  <option value="Roads">Roads</option>
                  <option value="Sanitation">Sanitation</option>
                  <option value="Streetlights">Streetlights</option>
                  <option value="Water Supply & Drainage">Water Supply & Drainage</option>
                  <option value="Others">Others</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-heading font-bold text-asphalt mb-1">
                  Location / Address
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  placeholder="Street name, landmark"
                  className="w-full px-3 py-2 text-xs font-sans rounded-control border border-border bg-white text-asphalt focus:outline-none focus:ring-1 focus:ring-signboard-blue"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-heading font-bold text-asphalt mb-1">
                Description <span className="text-alert-red">*</span>
              </label>
              <textarea
                required
                minLength={5}
                maxLength={2000}
                rows={4}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                placeholder="Describe the problem, severity, and any hazards..."
                className="w-full px-3 py-2 text-xs font-sans rounded-control border border-border bg-white text-asphalt focus:outline-none focus:ring-1 focus:ring-signboard-blue resize-none"
              />
              <span className="text-[10px] text-asphalt-muted font-sans mt-0.5 block text-right">
                {editDescription.length} / 2000
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingComplaint(null);
                  setActionError(null);
                }}
                disabled={submittingAction}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={submittingAction || editTitle.trim().length < 3 || editDescription.trim().length < 5}
              >
                {submittingAction ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save Changes</span>
                )}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Complaint Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingComplaint)}
        onClose={() => {
          if (!submittingAction) {
            setDeletingComplaint(null);
            setActionError(null);
          }
        }}
        title="Delete Complaint"
        maxWidth="max-w-md"
      >
        {deletingComplaint && (
          <div className="space-y-4">
            {actionError && (
              <div className="p-2.5 rounded-plate bg-alert-light border border-alert-red/30 text-xs text-alert-red flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            <p className="text-xs text-asphalt-muted leading-relaxed">
              Are you sure you want to permanently delete{' '}
              <strong className="text-asphalt font-semibold">&quot;{deletingComplaint.title}&quot;</strong>?
              This action will remove the complaint and all associated votes. This cannot be undone.
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDeletingComplaint(null);
                  setActionError(null);
                }}
                disabled={submittingAction}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={handleConfirmDelete}
                disabled={submittingAction}
              >
                {submittingAction ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Confirm Delete</span>
                )}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
