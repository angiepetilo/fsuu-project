import { useState, useEffect, useMemo } from "react";
import {
  X, CheckCircle, CheckCircle2, Clock, Play, Check, Loader2,
  FileText, Mail, FileCheck, BellRing, ShieldAlert, ShieldCheck, Ban, PackageCheck, AlertCircle, ChevronLeft
} from "lucide-react";
import api from "@/lib/axios";
import notify from "@/lib/notify";
import { usePermissions } from "@/hooks/usePermissions";
import { formatTime12, formatTimeRange12, formatDateTime } from "@/lib/dateUtils";
import { getOverdueMinutes, getInspectionEligibility, getTodayISO } from "@/lib/dateTimeUtils";
import { resolveStorageUrl } from "@/lib/utils";
import { formatPhilippineNumber } from "@/lib/phoneValidation";
import EquipBorrowHeader from "../borrow-modal/EquipBorrowHeader";
import EquipBorrowInspectionForm from "../borrow-modal/EquipBorrowInspectionForm";
import EquipBorrowUnitAssignment from "../borrow-modal/EquipBorrowUnitAssignment";
import EvidenceLightboxModal from "./booking-modal/EvidenceLightboxModal";
import ConfirmModal from "@/components/ui/ConfirmModal";

export default function EquipmentBorrowDetailModal({
  selected,
  setSelected,
  formatDate,
  showNotifyModal,
  setShowNotifyModal,
  notifyReason,
  setNotifyReason,
  handleSendNotification,
  handleAction,
  actionLoading,
  setActionLoading,
  isPage = false,
  onBack = null,
}) {
  const { isSuperAdmin, isStudentAssistant, hasPermission } = usePermissions();
  const canApprove = isSuperAdmin || hasPermission("equipment_borrowing.approve");
  const canReject = isSuperAdmin || hasPermission("equipment_borrowing.reject");
  const [notifyingUrgent, setNotifyingUrgent] = useState(false);
  const [assignedUnitSelections, setAssignedUnitSelections] = useState({});
  const [dbEquipmentTypes, setDbEquipmentTypes] = useState([]);
  const [physicalUnits, setPhysicalUnits] = useState([]);
  const [eqLoading, setEqLoading] = useState(false);
  const [fullImageModal, setFullImageModal] = useState(null);
  const [showCompleteConfirmModal, setShowCompleteConfirmModal] = useState(false);

  const handleCloseOrBack = () => {
    if (typeof onBack === "function") {
      onBack();
    } else if (typeof setSelected === "function") {
      setSelected(null);
      if (typeof setShowNotifyModal === "function") setShowNotifyModal(false);
    }
  };

  const handleNotifyUrgent = async () => {
    if (!selected?.id) return;
    const ref = selected?.tracking_number?.reference_code || selected?.reference_code || `EQ-2026-${selected?.id}`;
    setNotifyingUrgent(true);
    try {
      const res = await api.post(`/avr-equipment-borrowings/${selected.id}/notify-urgent`, {
        reason: "Urgent approval requested by Student Assistant for equipment dispatch."
      });
      const trackingNumber = res.data?.tracking_number || ref;
      notify.warning(
        `Urgent Approval with (${trackingNumber})`,
        res.data?.message || `Urgent approval notification dispatched for ${trackingNumber}. Notified Staff & Super Admin.`
      );
      window.dispatchEvent(new CustomEvent("urgent_approval_notified", {
        detail: {
          tracking_number: trackingNumber,
          reference_code: trackingNumber,
          type: "equipment_borrow",
          id: selected.id
        }
      }));
    } catch (err) {
      notify.error("Notification Failed", err.response?.data?.message || "Failed to dispatch urgent notification.");
    } finally {
      setNotifyingUrgent(false);
    }
  };

  // Post-Use Inspection State
  const [inspectionStatus, setInspectionStatus] = useState("clean");
  const [unitReturnedConditions, setUnitReturnedConditions] = useState({});
  const [violationNotes, setViolationNotes] = useState("");
  const [evidencePhoto, setEvidencePhoto] = useState([]);
  const [timeliness, setTimeliness] = useState("on_time"); // "on_time", "late"
  const [savingInspection, setSavingInspection] = useState(false);
  const [inspectionSuccessMsg, setInspectionSuccessMsg] = useState(null);
  const [initialPostState, setInitialPostState] = useState(null);

  // Memoized inspection changes check — toggles Save button visibility and gates the Complete button
  const hasInspectionChanges = useMemo(() => {
    if (!initialPostState) return false;
    const currentConditionsStr = JSON.stringify(unitReturnedConditions);
    const currentPhotosStr = JSON.stringify(evidencePhoto);
    return (
      inspectionStatus !== initialPostState.status ||
      timeliness !== initialPostState.timeliness ||
      violationNotes !== initialPostState.notes ||
      currentConditionsStr !== initialPostState.conditions ||
      currentPhotosStr !== initialPostState.photos
    );
  }, [initialPostState, inspectionStatus, timeliness, violationNotes, unitReturnedConditions, evidencePhoto]);

  // Pre-Use Inspection State
  const [preInspectionStatus, setPreInspectionStatus] = useState("clean");
  const [preUnitReturnedConditions, setPreUnitReturnedConditions] = useState({});
  const [preViolationNotes, setPreViolationNotes] = useState("");
  const [preEvidencePhoto, setPreEvidencePhoto] = useState([]);

  // Post-Use Inspection Ready Trigger State
  const [isReadyForPostInspection, setIsReadyForPostInspection] = useState(false);
  const [startingInspection, setStartingInspection] = useState(false);
  const [adminEarlyOverride, setAdminEarlyOverride] = useState(false);
  const [currentTick, setCurrentTick] = useState(() => Date.now());
  const [showEarlyOverrideModal, setShowEarlyOverrideModal] = useState(false);
  const [showEarlyReturnModal, setShowEarlyReturnModal] = useState(false);
  const [showCancelApprovedModal, setShowCancelApprovedModal] = useState(false);
  const [cancelRemarks, setCancelRemarks] = useState("");
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectionRemarks, setRejectionRemarks] = useState("");

  const handleStartInspection = async (forceOptions = {}) => {
    const safeOptions = (forceOptions && typeof forceOptions === "object" && !forceOptions.nativeEvent && !forceOptions._reactName)
      ? forceOptions
      : {};
    setIsReadyForPostInspection(true);
    setStartingInspection(true);
    try {
      const payload = adminEarlyOverride ? { force: true } : safeOptions;
      await api.post(`/avr-equipment-borrowings/${selected.id}/inspection`, payload);
      if (selected) {
        const ut = selected.tracking_number ? { ...selected.tracking_number, status: "inspection" } : { status: "inspection" };
        setSelected({ ...selected, status: "inspection", tracking_number: ut, trackingNumber: ut });
      }
      handleAction(selected.id, "inspection", payload);
    } catch (err) {
      console.warn("Failed to set inspection status:", err);
    } finally {
      setStartingInspection(false);
    }
  };

  // Email resend state
  const [resendLoading, setResendLoading] = useState(false);
  const [resendMsg, setResendMsg] = useState(null);

  // SMS notice state
  const [smsMsg, setSmsMsg] = useState(null);
  const [smsLoading, setSmsLoading] = useState(false);

  // Override State for Admin / SysAd
  const [isOverrideActive, setIsOverrideActive] = useState(false);
  const [overrideCategory, setOverrideCategory] = useState("PROJECTOR");
  const [overrideQuantity, setOverrideQuantity] = useState(2);

  // Restricted categories state
  const [restrictedCategories, setRestrictedCategories] = useState(() => {
    const raw = selected?.restricted_equipment;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "string") {
      try { return JSON.parse(raw); } catch { return []; }
    }
    return [];
  });

  useEffect(() => {
    const raw = selected?.restricted_equipment;
    if (Array.isArray(raw)) {
      setRestrictedCategories(raw);
    } else if (typeof raw === "string") {
      try { setRestrictedCategories(JSON.parse(raw)); } catch { setRestrictedCategories([]); }
    } else {
      setRestrictedCategories([]);
    }
  }, [selected?.id, selected?.restricted_equipment]);

  const handleToggleRestrictCategory = async (catIdentifier) => {
    if (!selected?.id) return;
    const catName = typeof catIdentifier === "object" ? (catIdentifier.category || catIdentifier.name) : catIdentifier;
    if (!catName) return;

    const isCurrentlyRestricted = restrictedCategories.some(
      (c) => String(c).toLowerCase().trim() === String(catName).toLowerCase().trim()
    );

    let nextRestricted;
    if (isCurrentlyRestricted) {
      nextRestricted = restrictedCategories.filter(
        (c) => String(c).toLowerCase().trim() !== String(catName).toLowerCase().trim()
      );
    } else {
      nextRestricted = [...restrictedCategories, catName];
    }

    setRestrictedCategories(nextRestricted);

    try {
      const res = await api.put(`/avr-equipment-borrowings/${selected.id}/restrict-equipment`, {
        restricted_equipment: nextRestricted
      });
      if (setSelected) {
        setSelected(prev => ({
          ...prev,
          restricted_equipment: nextRestricted
        }));
      }
      if (isCurrentlyRestricted) {
        notify.success(
          "Category Unrestricted",
          `"${catName}" has been unrestricted.`
        );
      } else {
        notify.error(
          "Category Restricted",
          `"${catName}" is marked as restricted and will not be approved.`
        );
      }
    } catch (err) {
      // Revert on failure
      setRestrictedCategories(restrictedCategories);
      notify.error("Failed to update restriction", err.response?.data?.message || err.message);
    }
  };

  // Active bookings list for schedule overlap checking
  const [allVenueBookings, setAllVenueBookings] = useState([]);
  const [allEquipmentBorrows, setAllEquipmentBorrows] = useState([]);

  // Fetch real equipment units and types from DB ONLY when modal is open
  useEffect(() => {
    if (!selected || !selected.id) return;
    setEqLoading(true);
    Promise.all([
      api.get("/general/equipment-units").catch(() => ({ data: [] })),
      api.get("/general/equipment-types").catch(() => ({ data: [] })),
      api.get("/avr-venue-bookings").catch(() => ({ data: [] })),
      api.get("/avr-equipment-borrowings").catch(() => ({ data: [] })),
    ])
      .then(([unitsRes, typesRes, vbRes, ebRes]) => {
        const uData = Array.isArray(unitsRes.data) ? unitsRes.data : unitsRes.data?.data ?? [];
        const tData = Array.isArray(typesRes.data) ? typesRes.data : typesRes.data?.data ?? [];
        const vbData = Array.isArray(vbRes.data) ? vbRes.data : (vbRes.data?.data ?? []);
        const ebData = Array.isArray(ebRes.data) ? ebRes.data : (ebRes.data?.data ?? []);
        setPhysicalUnits(uData);
        setDbEquipmentTypes(tData);
        setAllVenueBookings(vbData);
        setAllEquipmentBorrows(ebData);
      })
      .finally(() => setEqLoading(false));
  }, [selected?.id]);

  const getRequestedCategories = () => {
    if (!selected) return [];
    let categories = [];

    if (Array.isArray(selected.items) && selected.items.length > 0) {
      categories = selected.items.map((item) => {
        const dbType = (dbEquipmentTypes || []).find(t => String(t.id) === String(item.equipment_type_id)) || item.equipment_type || item.equipmentType;
        const name = dbType?.eq_name || dbType?.name || item.equipment_type?.eq_name || item.equipment_type?.name || item.equipmentType?.eq_name || item.equipmentType?.name || item.equipment_name || item.name || "Equipment Item";
        const reqQty = parseInt(item.quantity_requested || item.quantity || 1, 10);
        const isScreen = String(name).toLowerCase().includes("screen");
        const rawBuilt = isScreen ? [] : (item.built_in_names ||
          dbType?.built_in_names ||
          item.equipment_type?.built_in_names ||
          item.equipmentType?.built_in_names ||
          item.built_in_units ||
          dbType?.built_in_units ||
          item.equipment_type?.built_in_units ||
          item.equipmentType?.built_in_units ||
          []);
        const builtInList = Array.isArray(rawBuilt) ? rawBuilt : (typeof rawBuilt === 'string' ? JSON.parse(rawBuilt || '[]') : []);

        const builtInNames = builtInList.map((bi) => {
          if (typeof bi === 'string' && isNaN(Number(bi))) {
            return bi.trim();
          }
          const match = (dbEquipmentTypes || []).find(t => String(t.id) === String(bi) || (t.eq_name || t.name || '').toLowerCase() === String(bi).toLowerCase());
          return match ? (match.eq_name || match.name) : (isNaN(Number(bi)) ? String(bi) : null);
        }).filter(Boolean);

        return {
          category: name,
          quantity: Math.max(reqQty, 1),
          equipment_type_id: item.equipment_type_id || dbType?.id || item.equipment_type?.id || item.equipmentType?.id,
          builtInNames: Array.from(new Set(builtInNames)),
        };
      });
    } else if (selected.equipment_name || selected.equipment) {
      const name = selected.equipment_name || selected.equipment;
      const reqQty = parseInt(selected.quantity || selected.qty || 1, 10);
      const isScreen = String(name).toLowerCase().includes("screen");
      const matchedDb = (dbEquipmentTypes || []).find(t => String(t.id) === String(selected.equipment_type_id) || (t.eq_name || t.name || '').toLowerCase() === String(name).toLowerCase());
      const rawBuilt = isScreen ? [] : (matchedDb?.built_in_names || matchedDb?.built_in_units || selected.built_in_names || selected.built_in_units || []);
      const builtInList = Array.isArray(rawBuilt) ? rawBuilt : (typeof rawBuilt === 'string' ? JSON.parse(rawBuilt || '[]') : []);
      const builtInNames = builtInList.map((bi) => {
        if (typeof bi === 'string' && isNaN(Number(bi))) return bi.trim();
        const match = (dbEquipmentTypes || []).find(t => String(t.id) === String(bi) || (t.eq_name || t.name || '').toLowerCase() === String(bi).toLowerCase());
        return match ? (match.eq_name || match.name) : (isNaN(Number(bi)) ? String(bi) : null);
      }).filter(Boolean);

      categories = [{
        category: name,
        quantity: Math.max(reqQty, 1),
        equipment_type_id: selected.equipment_type_id || matchedDb?.id,
        builtInNames: Array.from(new Set(builtInNames)),
      }];
    }
    return categories;
  };

  // Restore assigned physical unit barcodes from DB and localStorage
  useEffect(() => {
    if (selected && selected.id) {
      let savedUnits = {};

      const reqCats = getRequestedCategories();

      if (selected.assigned_units) {
        if (typeof selected.assigned_units === "object" && !Array.isArray(selected.assigned_units)) {
          savedUnits = { ...selected.assigned_units };
        } else if (Array.isArray(selected.assigned_units)) {
          let globalUnitIdx = 0;
          reqCats.forEach((catObj, cIdx) => {
            const qty = parseInt(catObj.quantity, 10) || 1;
            for (let u = 0; u < qty; u++) {
              if (selected.assigned_units[globalUnitIdx] !== undefined) {
                const uCode = String(selected.assigned_units[globalUnitIdx]);
                savedUnits[`${cIdx}-${u}`] = uCode;
                savedUnits[`${catObj.category}-${u}`] = uCode;
                globalUnitIdx++;
              }
            }
          });
        } else if (typeof selected.assigned_units === "string") {
          try {
            const parsed = JSON.parse(selected.assigned_units);
            if (Array.isArray(parsed)) {
              let globalUnitIdx = 0;
              reqCats.forEach((catObj, cIdx) => {
                const qty = parseInt(catObj.quantity, 10) || 1;
                for (let u = 0; u < qty; u++) {
                  if (parsed[globalUnitIdx] !== undefined) {
                    const uCode = String(parsed[globalUnitIdx]);
                    savedUnits[`${cIdx}-${u}`] = uCode;
                    savedUnits[`${catObj.category}-${u}`] = uCode;
                    globalUnitIdx++;
                  }
                }
              });
            } else if (typeof parsed === "object") {
              savedUnits = parsed;
            }
          } catch {}
        }
      }

      if (Object.keys(savedUnits).length === 0) {
        try {
          const localData = localStorage.getItem(`fsuu_assigned_units_eb_${selected.id}`);
          if (localData) {
            const parsed = JSON.parse(localData);
            if (parsed && typeof parsed === "object") {
              savedUnits = parsed;
            }
          }
        } catch {}
      }

      setAssignedUnitSelections(savedUnits);

      // Auto-detect late return by comparing scheduled end time against current time
      const overdueMins = getOverdueMinutes(
        selected.date_of_usage || selected.start_datetime,
        selected.time_end || selected.end_datetime
      );
      const defaultTimeliness = (overdueMins > 0 || selected.is_late || (selected.status || "").toLowerCase().includes("late") || String(selected.violation_type || "").toLowerCase().includes("late") || String(selected.violation || "").toLowerCase().includes("late") || selected.timeliness === "late") ? "late" : (selected.timeliness || "on_time");
      const defaultInspStatus = (selected.condition === "damaged" || selected.condition === "lost" || selected.inspection_condition === "damaged" || selected.inspection_condition === "lost") ? "violation" : "clean";
      const defaultViolationNotes = selected.violation || selected.inspection_notes || "";
      const defaultUnitConditions = (selected.unit_conditions && typeof selected.unit_conditions === "object") ? selected.unit_conditions : {};

      // Reset inspection states to clean blank defaults for new records
      setPreViolationNotes("");
      setViolationNotes(defaultViolationNotes);
      setPreInspectionStatus("clean");
      setInspectionStatus(defaultInspStatus);
      setPreUnitReturnedConditions({});
      setUnitReturnedConditions(defaultUnitConditions);
      setPreEvidencePhoto([]);
      setEvidencePhoto([]);
      setTimeliness(defaultTimeliness);

      // Initialize base initialPostState so hasInspectionChanges is false on mount
      setInitialPostState({
        status: defaultInspStatus,
        timeliness: defaultTimeliness,
        notes: defaultViolationNotes,
        conditions: JSON.stringify(defaultUnitConditions),
        photos: JSON.stringify([])
      });

      // Check local storage backup first
      try {
        const localPre = localStorage.getItem(`fsuu_inspection_pre_use_eb_${selected.id}`);
        if (localPre) {
          const p = JSON.parse(localPre);
          if (p.notes) setPreViolationNotes(p.notes);
          if (p.condition === "damaged" || p.condition === "violation") setPreInspectionStatus("violation");
          else if (p.condition === "good" || p.condition === "clean") setPreInspectionStatus("clean");
          if (p.unit_conditions) setPreUnitReturnedConditions(p.unit_conditions);
        }
        const localPost = localStorage.getItem(`fsuu_inspection_post_use_eb_${selected.id}`);
        if (localPost) {
          const p = JSON.parse(localPost);
          if (p.notes) setViolationNotes(p.notes);
          if (p.condition === "damaged" || p.condition === "violation") setInspectionStatus("violation");
          else if (p.condition === "good" || p.condition === "clean") setInspectionStatus("clean");
          if (p.unit_conditions) setUnitReturnedConditions(p.unit_conditions);
        }
      } catch {}

      const isBorrowCompleted = ['completed', 'done', 'returned', 'damaged', 'lost'].includes(String(selected.status || selected.tracking_number?.status || '').toLowerCase());

      const applyPostInspection = (postUse) => {
        if (!postUse) return;
        // Parse assigned_units (may be JSON string or object from DB)
        let auData = postUse.assigned_units;
        if (typeof auData === 'string') { try { auData = JSON.parse(auData); } catch { auData = {}; } }
        if (auData && typeof auData === 'object' && isBorrowCompleted) {
          setAssignedUnitSelections((prev) => ({ ...prev, ...auData }));
        }
        // Parse unit_conditions (may be JSON string or object)
        let ucData = postUse.unit_conditions;
        if (typeof ucData === 'string') { try { ucData = JSON.parse(ucData); } catch { ucData = {}; } }
        if (ucData && typeof ucData === 'object') {
          setUnitReturnedConditions((prev) => ({ ...prev, ...ucData }));
        }
        const postStatus = (postUse.condition === "damaged" || postUse.condition === "violation" || postUse.condition === "lost") ? "violation" : "clean";
        setInspectionStatus(postStatus);
        const postTimeliness = postUse.timeliness || defaultTimeliness;
        setTimeliness(postTimeliness);
        const postNotes = postUse.notes || "";
        setViolationNotes(postNotes);
        
        // Hydrate multi-photo evidence
        const rawPhoto = postUse.evidence_photos || postUse.evidence_photo || postUse.evidence_image || selected.evidence_photos || selected.evidence_photo || selected.evidence_image;
        let photoList = [];
        if (Array.isArray(rawPhoto)) {
          photoList = rawPhoto.filter(Boolean);
        } else if (typeof rawPhoto === 'string' && (rawPhoto.startsWith('[') || rawPhoto.startsWith('{'))) {
          try {
            const parsed = JSON.parse(rawPhoto);
            photoList = Array.isArray(parsed) ? parsed.filter(Boolean) : [rawPhoto];
          } catch {
            photoList = [rawPhoto];
          }
        } else if (rawPhoto) {
          photoList = [rawPhoto];
        }
        setEvidencePhoto(photoList);

        setInitialPostState({
          status: postStatus,
          timeliness: postTimeliness,
          notes: postNotes,
          conditions: JSON.stringify(ucData || {}),
          photos: JSON.stringify(photoList || [])
        });
      };

      const applyPreInspection = (preUse) => {
        if (!preUse) return;
        // Parse unit_conditions for pre-use (may be JSON string)
        let preUc = preUse.unit_conditions;
        if (typeof preUc === 'string') { try { preUc = JSON.parse(preUc); } catch { preUc = {}; } }
        if (preUc && typeof preUc === 'object') {
          setPreUnitReturnedConditions((prev) => ({ ...prev, ...preUc }));
        }
        if (preUse.condition === "damaged" || preUse.condition === "violation") {
          setPreInspectionStatus("violation");
        } else if (preUse.condition === "good" || preUse.condition === "clean") {
          setPreInspectionStatus("clean");
        }
        if (preUse.notes) {
          setPreViolationNotes(preUse.notes);
        }

        // Hydrate pre-inspection multi-photo evidence
        const rawPrePhoto = preUse.evidence_photos || preUse.evidence_photo || preUse.evidence_image;
        let prePhotoList = [];
        if (Array.isArray(rawPrePhoto)) {
          prePhotoList = rawPrePhoto.filter(Boolean);
        } else if (typeof rawPrePhoto === 'string' && (rawPrePhoto.startsWith('[') || rawPrePhoto.startsWith('{'))) {
          try {
            const parsed = JSON.parse(rawPrePhoto);
            prePhotoList = Array.isArray(parsed) ? parsed.filter(Boolean) : [rawPrePhoto];
          } catch {
            prePhotoList = [rawPrePhoto];
          }
        } else if (rawPrePhoto) {
          prePhotoList = [rawPrePhoto];
        }
        setPreEvidencePhoto(prePhotoList);
      };

      // 1. Immediately apply if inspections were already eager-loaded on selected (eliminates 3s delay & prevents flashing default values)
      const existingList = Array.isArray(selected.inspections) ? selected.inspections : (selected.inspection ? [selected.inspection] : []);
      if (existingList.length > 0) {
        const syncPost = existingList.find(i => i.inspection_type === 'post_use')
          || existingList.find(i => i.inspection_type === 'post_event')
          || existingList.find(i => i.inspection_type && i.inspection_type !== 'pre_use')
          || existingList[0];
        const syncPre = existingList.find(i => i.inspection_type === 'pre_use');
        if (syncPost) applyPostInspection(syncPost);
        if (syncPre) applyPreInspection(syncPre);
      }

      // 2. Background fresh fetch from API
      // Accept both 'post_use' (saved via Save button) and 'post_event' (saved via Complete action)
      api.get(`/inspections?inspectable_id=${selected.id}&inspectable_type=equipment_borrow`)
        .then((res) => {
          const list = Array.isArray(res.data) ? res.data : res.data?.data ?? [];
          
          const preUse = list.find(i => i.inspection_type === 'pre_use');
          const postUse = list.find(i => i.inspection_type === 'post_use')
            || list.find(i => i.inspection_type === 'post_event')
            || list.find(i => i.inspection_type && i.inspection_type !== 'pre_use');

          if (postUse) applyPostInspection(postUse);
          if (preUse) applyPreInspection(preUse);
        })
        .catch(() => {});
    }
  }, [selected?.id]);

  const requestedCategories = useMemo(() => getRequestedCategories(), [selected, dbEquipmentTypes]);

  const rawStatus = (selected?.status || selected?.tracking_number?.status || "").toLowerCase();
  const currentStatus = isReadyForPostInspection ? "inspection" : rawStatus;
  const isPending = currentStatus === "pending";
  const isApproved = currentStatus === "approved";
  const isOngoing = currentStatus === "ongoing" || currentStatus === "on-going";
  const isInspection = currentStatus === "inspection" || currentStatus === "post-inspection";
  const isCompleted = currentStatus === "completed" || currentStatus === "done" || currentStatus === "returned" || currentStatus === "damaged" || currentStatus === "lost" || currentStatus === "late return" || currentStatus === "returned late";
  const isCancelledOrRejected = currentStatus.includes("reject") || currentStatus.includes("cancel");
  const isPostUseEligible = isOngoing || isInspection || isCompleted;

  useEffect(() => {
    if (!isOngoing) return;
    const interval = setInterval(() => {
      setCurrentTick(Date.now());
    }, 10000);
    return () => clearInterval(interval);
  }, [isOngoing]);

  const ebScheduledDate = selected?.extend_of_date_returned 
    || selected?.return_due_date 
    || selected?.expected_return_date 
    || selected?.date_of_usage 
    || selected?.start_datetime;
  const ebScheduledTime = selected?.time_end || selected?.end_datetime || "17:00";

  const inspectionEligibility = useMemo(() => {
    if (!isOngoing) return { isReady: true, minutesUntilUnlock: 0, unlockTimeStr: "", reason: "" };
    return getInspectionEligibility(ebScheduledDate, ebScheduledTime, 30);
  }, [isOngoing, ebScheduledDate, ebScheduledTime, currentTick]);

  const isInspectionReady = isOngoing ? (inspectionEligibility.isReady || adminEarlyOverride) : true;

  const hasLostUnits = Boolean(selected?.is_lost) || String(selected?.condition || '').toLowerCase() === 'lost' || String(selected?.inspection_condition || '').toLowerCase() === 'lost' || Object.values(unitReturnedConditions || {}).some(v => String(v).toLowerCase() === 'lost');
  const hasDamagedUnits = Boolean(selected?.has_damage) || String(selected?.condition || '').toLowerCase() === 'damaged' || String(selected?.inspection_condition || '').toLowerCase() === 'damaged' || Object.values(unitReturnedConditions || {}).some(v => String(v).toLowerCase() === 'damaged');

  const headerStatus = isReadyForPostInspection
    ? "inspection"
    : (isCompleted
      ? (hasLostUnits ? "lost" : (hasDamagedUnits ? "damaged" : "completed"))
      : rawStatus);

  const formatDateTimeFiled = formatDateTime;

  // Helper: Normalize time string to 24-hour HH:MM:SS
  const normalizeTimeTo24h = (tStr) => {
    if (!tStr) return "00:00:00";
    const clean = String(tStr).trim();
    if (clean.includes("AM") || clean.includes("PM")) {
      try {
        const d = new Date(`1970-01-01 ${clean}`);
        if (!isNaN(d.getTime())) return d.toTimeString().slice(0, 8);
      } catch {}
    }
    const parts = clean.split(":");
    return `${(parts[0] || "00").padStart(2, "0")}:${(parts[1] || "00").padStart(2, "0")}:${(parts[2] || "00").padStart(2, "0")}`;
  };

  const cleanDateStr = (val) => {
    if (!val) return null;
    const s = String(val).trim();
    if (s.includes("T")) return s.split("T")[0];
    if (s.includes(" ")) return s.split(" ")[0];
    return s.slice(0, 10);
  };

  const getBookingRange = (b) => {
    if (!b) return null;
    const rawStartD = b.date_of_usage || b.start_datetime || b.date;
    const startD = cleanDateStr(rawStartD);
    const rawEndD = b.reservation_end_date || b.end_date || b.end_datetime || rawStartD;
    const endD = cleanDateStr(rawEndD) || startD;
    const startT = normalizeTimeTo24h(b.time_start || (b.start_datetime ? b.start_datetime.slice(11, 19) : null) || "08:00:00");
    const endT = normalizeTimeTo24h(b.time_end || (b.end_datetime ? b.end_datetime.slice(11, 19) : null) || "17:00:00");
    if (!startD) return null;
    return {
      startMs: new Date(`${startD}T${startT}`).getTime(),
      endMs: new Date(`${endD}T${endT}`).getTime(),
    };
  };

  const isScheduleConflicting = (rangeA, rangeB) => {
    if (!rangeA || !rangeB) return false;
    if (isNaN(rangeA.startMs) || isNaN(rangeA.endMs) || isNaN(rangeB.startMs) || isNaN(rangeB.endMs)) return false;
    return rangeA.startMs < rangeB.endMs && rangeA.endMs > rangeB.startMs;
  };

  // Barcodes already assigned in other ACTIVE bookings that overlap with this borrowing's schedule
  const overlappingReservedBarcodes = useMemo(() => {
    if (!selected) return new Set();
    const selectedRange = getBookingRange(selected);
    if (!selectedRange) return new Set();

    const reserved = new Set();
    const inactiveStatuses = ["completed", "done", "returned", "rejected", "cancelled", "cancelled_by_user", "damaged", "lost", "solved"];

    const extractBarcodes = (au) => {
      if (!au) return;
      if (typeof au === "string") {
        try { au = JSON.parse(au); } catch { au = {}; }
      }
      if (Array.isArray(au)) {
        au.forEach((bCode) => { if (bCode) reserved.add(String(bCode).trim().toUpperCase()); });
      } else if (au && typeof au === "object") {
        Object.values(au).forEach((bCode) => { if (bCode) reserved.add(String(bCode).trim().toUpperCase()); });
      }
    };

    allVenueBookings.forEach((vb) => {
      const st = String(vb.status || vb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const vbRange = getBookingRange(vb);
      if (isScheduleConflicting(selectedRange, vbRange)) {
        extractBarcodes(vb.assigned_units);
        try {
          const loc = localStorage.getItem(`fsuu_assigned_units_vb_${vb.id}`) || localStorage.getItem(`fsuu_assigned_units_${vb.id}`);
          if (loc) extractBarcodes(loc);
        } catch {}
      }
    });

    allEquipmentBorrows.forEach((eb) => {
      if (String(eb.id) === String(selected.id)) return;
      const st = String(eb.status || eb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const ebRange = getBookingRange(eb);
      if (isScheduleConflicting(selectedRange, ebRange)) {
        extractBarcodes(eb.assigned_units);
        try {
          const loc = localStorage.getItem(`fsuu_assigned_units_eb_${eb.id}`);
          if (loc) extractBarcodes(loc);
        } catch {}
      }
    });

    return reserved;
  }, [selected, allVenueBookings, allEquipmentBorrows]);

  // Map of equipment_type_id -> total qty "soft-reserved" by OTHER overlapping active bookings
  // (i.e., bookings that requested units of a category but may not have been assigned a barcode yet)
  const overlappingCategoryQtyMap = useMemo(() => {
    if (!selected) return {};
    const selectedRange = getBookingRange(selected);
    if (!selectedRange) return {};

    const qtyMap = {}; // { equipment_type_id: totalRequestedQty }
    const inactiveStatuses = ["completed", "done", "returned", "rejected", "cancelled", "cancelled_by_user", "damaged", "lost", "solved"];

    const addItemQty = (items) => {
      if (!Array.isArray(items)) return;
      items.forEach((item) => {
        const typeId = String(item.equipment_type_id || item.equipment_type?.id || item.equipmentType?.id || "").trim();
        const qty = parseInt(item.quantity_requested || item.quantity || 1, 10) || 1;
        if (typeId) qtyMap[typeId] = (qtyMap[typeId] || 0) + qty;
      });
    };

    // 1. Venue Bookings
    allVenueBookings.forEach((vb) => {
      const st = String(vb.status || vb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const vbRange = getBookingRange(vb);
      if (!isScheduleConflicting(selectedRange, vbRange)) return;
      addItemQty(vb.equipment_items || vb.items || vb.venue_booking_equipment || []);
    });

    // 2. Other Equipment Borrowings
    allEquipmentBorrows.forEach((eb) => {
      if (String(eb.id) === String(selected.id)) return;
      const st = String(eb.status || eb.tracking_number?.status || "").toLowerCase();
      if (inactiveStatuses.includes(st)) return;
      const ebRange = getBookingRange(eb);
      if (!isScheduleConflicting(selectedRange, ebRange)) return;
      addItemQty(eb.items || eb.equipment_items || []);
    });

    return qtyMap;
  }, [selected, allVenueBookings, allEquipmentBorrows]);

  // Physical units that are bundled as built-in components inside another parent unit
  const bundledUnitIds = useMemo(() => {
    const ids = new Set();
    (physicalUnits || []).forEach((parent) => {
      let rawList = parent.built_in_units;
      if (typeof rawList === "string") {
        try { rawList = JSON.parse(rawList); } catch { rawList = []; }
      }
      if (Array.isArray(rawList)) {
        rawList.forEach((biId) => {
          if (biId) ids.add(String(biId).trim().toUpperCase());
        });
      }
    });
    return ids;
  }, [physicalUnits]);

  // Set of barcodes / unit IDs that are compromised (damaged, lost, under repair, unavailable)
  // OR belong to a bundle where ANY component (parent or child) is damaged or lost.
  const compromisedUnitKeys = useMemo(() => {
    const directlyCompromised = new Set();
    const parentToChildren = new Map();
    const childToParents = new Map();

    const isDirectlyBad = (u) => {
      const cond = String(u.condition || "").toLowerCase().trim();
      const stat = String(u.status || "").toLowerCase().trim();
      return (
        cond === "damaged" || cond === "lost" || cond === "under repair" ||
        stat === "damaged" || stat === "lost" || stat === "decommissioned" ||
        stat === "under_maintenance" || stat === "unavailable"
      );
    };

    (physicalUnits || []).forEach((u) => {
      const uKeys = [
        String(u.id).trim().toUpperCase(),
        u.barcode ? String(u.barcode).trim().toUpperCase() : null,
        u.serial_number ? String(u.serial_number).trim().toUpperCase() : null,
      ].filter(Boolean);

      if (isDirectlyBad(u)) {
        uKeys.forEach((k) => directlyCompromised.add(k));
      }

      let built = u.built_in_units;
      if (typeof built === "string") {
        try { built = JSON.parse(built); } catch { built = []; }
      }
      if (Array.isArray(built) && built.length > 0) {
        const childKeys = built.map((c) => String(c).trim().toUpperCase()).filter(Boolean);
        uKeys.forEach((pk) => {
          if (!parentToChildren.has(pk)) parentToChildren.set(pk, new Set());
          childKeys.forEach((ck) => parentToChildren.get(pk).add(ck));
        });
        childKeys.forEach((ck) => {
          if (!childToParents.has(ck)) childToParents.set(ck, new Set());
          uKeys.forEach((pk) => childToParents.get(ck).add(pk));
        });
      }
    });

    const allCompromised = new Set(directlyCompromised);
    let changed = true;
    while (changed) {
      changed = false;
      childToParents.forEach((parents, childKey) => {
        if (allCompromised.has(childKey)) {
          parents.forEach((pk) => {
            if (!allCompromised.has(pk)) {
              allCompromised.add(pk);
              changed = true;
            }
          });
        }
      });
      parentToChildren.forEach((children, parentKey) => {
        if (allCompromised.has(parentKey)) {
          children.forEach((ck) => {
            if (!allCompromised.has(ck)) {
              allCompromised.add(ck);
              changed = true;
            }
          });
        }
      });
    }

    return allCompromised;
  }, [physicalUnits]);

  const getAvailableUnitsForCategory = (catName, eqTypeId) => {
    if (!catName || catName === "NONE") return physicalUnits;

    // 1. First priority: match by equipment_type_id
    let matched = [];
    if (eqTypeId) {
      matched = physicalUnits.filter((u) => {
        const uTypeId = u.equipment_type_id || u.equipmentType?.id || u.equipment_type?.id;
        return String(uTypeId) === String(eqTypeId);
      });
    }

    const cleanCat = String(catName).trim().toUpperCase();

    // 2. Exact Category Match
    if (matched.length === 0) {
      matched = physicalUnits.filter((u) => {
        const uCatName = String(u.equipmentType?.eq_name || u.equipmentType?.name || u.equipment_type?.eq_name || u.equipment_type?.name || u.category || "").toUpperCase().trim();
        return uCatName === cleanCat;
      });
    }

    // 3. Strict Discrimination & Unit Name matching
    if (matched.length === 0) {
      matched = physicalUnits.filter((u) => {
        const uCatName = String(u.equipmentType?.eq_name || u.equipmentType?.name || u.equipment_type?.eq_name || u.equipment_type?.name || u.category || "").toUpperCase().trim();
        const uUnitName = String(u.name || "").toUpperCase().trim();

        // Strict discrimination
        if (cleanCat === "PROJECTOR" && (uCatName.includes("SCREEN") || uUnitName.includes("SCREEN"))) return false;
        if (cleanCat === "MICROPHONE" && (uCatName.includes("WIRELESS") || uUnitName.includes("WIRELESS") || uUnitName.includes("WMIC"))) return false;
        if (cleanCat.includes("WIRELESS") && (!uCatName.includes("WIRELESS") && !uUnitName.includes("WIRELESS") && !uUnitName.includes("WMIC"))) return false;

        return uCatName === cleanCat || uUnitName.startsWith(`${cleanCat} `) || uUnitName.startsWith(`${cleanCat}-`) || uUnitName === cleanCat;
      });
    }

    // 4. Schedule overlap & condition filtering
    const available = matched.filter((unit) => {
      const uCond = String(unit.condition || "good").toLowerCase();
      if (uCond === "damaged" || uCond === "lost" || uCond === "under repair") return false;

      const uStat = String(unit.status || "available").toLowerCase();
      if (uStat === "damaged" || uStat === "lost" || uStat === "decommissioned" || uStat === "under_maintenance" || uStat === "unavailable") return false;

      const uIdStr = String(unit.id).trim().toUpperCase();
      const uBarcodeStr = unit.barcode ? String(unit.barcode).trim().toUpperCase() : null;
      const uSerialStr = unit.serial_number ? String(unit.serial_number).trim().toUpperCase() : null;
      const bCode = String(unit.barcode || unit.serial_number || unit.code || unit.id || "").trim().toUpperCase();

      // Exclude units currently released / in-use unless assigned to this current borrowing
      if (["released", "in_use", "in-use", "borrowed"].includes(uStat)) {
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          (v) => {
            const up = String(v).trim().toUpperCase();
            return up === bCode || up === uIdStr || (uBarcodeStr && up === uBarcodeStr) || (uSerialStr && up === uSerialStr);
          }
        );
        if (!isCurrentSlotAssignment) return false;
      }

      if (
        compromisedUnitKeys.has(uIdStr) ||
        (uBarcodeStr && compromisedUnitKeys.has(uBarcodeStr)) ||
        (uSerialStr && compromisedUnitKeys.has(uSerialStr))
      ) {
        return false;
      }

      // 4b. Exclude units that are bundled inside another equipment unit (they are not standalone available)
      if (
        bundledUnitIds.has(uIdStr) ||
        (uBarcodeStr && bundledUnitIds.has(uBarcodeStr)) ||
        (uSerialStr && bundledUnitIds.has(uSerialStr))
      ) {
        // If it's already assigned to a slot in THIS modal, keep it visible
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          (v) => String(v).trim().toUpperCase() === uBarcodeStr || String(v).trim().toUpperCase() === uIdStr
        );
        if (!isCurrentSlotAssignment) return false;
      }

      if (bCode && overlappingReservedBarcodes.has(bCode)) {
        // Allow if it's already assigned to a slot in this modal
        const isCurrentSlotAssignment = Object.values(assignedUnitSelections || {}).some(
          (v) => String(v).trim().toUpperCase() === bCode
        );
        if (!isCurrentSlotAssignment) return false;
      }

      return true;
    });

    // Note: We intentionally do NOT apply quantity-based soft-reservation here.
    // Units are already excluded when they have a confirmed barcode assignment in
    // a conflicting booking (via overlappingReservedBarcodes above).
    // A quantity-only soft-reserve would incorrectly hide units from admins when
    // another borrowing has requested but not yet assigned any specific barcodes.
    // Sort available units by sequence number (seq_no) ascending (#001, #002, ...)
    available.sort((a, b) => {
      const extractSeq = (item) => {
        const raw = item?.seq_no ?? item?.sequence_no ?? item?.seqNo;
        if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
          const m = String(raw).trim().match(/\d+/);
          if (m) return parseInt(m[0], 10);
        }
        const fb = `${item?.name || ""} ${item?.model || ""}`.match(/#(\d+)/);
        return fb ? parseInt(fb[1], 10) : Number.MAX_SAFE_INTEGER;
      };
      const seqA = extractSeq(a);
      const seqB = extractSeq(b);
      if (seqA !== seqB) return seqA - seqB;
      const codeA = String(a?.barcode || a?.serial_number || a?.id || "");
      const codeB = String(b?.barcode || b?.serial_number || b?.id || "");
      return codeA.localeCompare(codeB, undefined, { numeric: true });
    });

    return available;
  };

  const categoriesToRender = isOverrideActive
    ? [{ category: overrideCategory, quantity: overrideQuantity }]
    : requestedCategories;

  const getDocumentUrl = () => {
    if (!selected) return null;
    const docPath =
      selected.endorsement_url ||
      selected.endorsement_letter_url ||
      selected.endorsement_letter ||
      selected.endorsement_file ||
      selected.file_path ||
      selected.attachment;

    return resolveStorageUrl(docPath);
  };

  const docUrl = getDocumentUrl();

  const handleResendEmail = async () => {
    setResendLoading(true);
    try {
      const res = await api.post(`/avr-equipment-borrowings/${selected.id}/resend-email`);
      setResendMsg(res.data?.message || "Email delivery resent successfully.");
      setTimeout(() => setResendMsg(null), 4000);
    } catch (err) {
      setResendMsg(err.response?.data?.message || "Failed to resend email.");
      setTimeout(() => setResendMsg(null), 4000);
    } finally {
      setResendLoading(false);
    }
  };

  const handleSendOverdueSms = async () => {
    return handleSendReturnReminder("both");
  };

  const handleSendReturnReminder = async (channel = "both", customMsg = null) => {
    if (!selected?.id) return;
    setSmsLoading(true);
    try {
      const res = await api.post(`/avr-equipment-borrowings/${selected.id}/send-return-reminder`, {
        channel,
        message: customMsg,
      });
      setSmsMsg(res.data?.message || "Return reminder dispatched successfully.");
      setTimeout(() => setSmsMsg(null), 5000);
    } catch (err) {
      setSmsMsg(err.response?.data?.message || "Failed to send return reminder.");
      setTimeout(() => setSmsMsg(null), 5000);
    } finally {
      setSmsLoading(false);
    }
  };

  // Helper: Normalize unit_conditions to use ONLY barcode keys (not positional "0-0" AND barcode).
  const normalizeUnitConditions = (rawConditions, assignedUnits) => {
    if (!rawConditions || typeof rawConditions !== "object") return rawConditions || {};
    const normalized = {};
    Object.entries(rawConditions).forEach(([key, condVal]) => {
      const barcode = assignedUnits ? assignedUnits[key] : null;
      if (barcode) {
        normalized[barcode] = condVal;
      } else {
        normalized[key] = condVal;
      }
    });
    return normalized;
  };

  const handleSaveInspection = async (e, typeOverride = null) => {
    if (e) e.preventDefault();
    setSavingInspection(true);
    
    const inspectionType = typeOverride || (isPostUseEligible ? "post_use" : "pre_use");
    const isPreUse = inspectionType === "pre_use";

    // 1. Persist assigned physical unit barcodes directly to borrowing record in DB & local cache
    if (selected && selected.id && assignedUnitSelections) {
      try {
        localStorage.setItem(`fsuu_assigned_units_eb_${selected.id}`, JSON.stringify(assignedUnitSelections));
        await api.put(`/avr-equipment-borrowings/${selected.id}/assign-units`, { assigned_units: assignedUnitSelections }).catch(() => {});
      } catch {}
    }

    const rawConditions = isPreUse ? preUnitReturnedConditions : unitReturnedConditions;
    const normalizedConditions = normalizeUnitConditions(rawConditions, assignedUnitSelections);

    const hasLostUnit = Object.values(normalizedConditions || {}).some(v => String(v).toLowerCase() === "lost");
    const hasDamagedUnit = Object.values(normalizedConditions || {}).some(v => String(v).toLowerCase() === "damaged");
    const activeInspStatus = isPreUse ? preInspectionStatus : inspectionStatus;
    const resolvedCondition = (activeInspStatus === "lost" || hasLostUnit) ? "lost" : ((activeInspStatus === "violation" || hasDamagedUnit) ? "damaged" : "good");

    const payload = {
      inspectable_type: "equipment_borrow",
      inspectable_id: selected.id,
      inspection_type: inspectionType,
      condition: resolvedCondition,
      timeliness: timeliness,
      notes: isPreUse ? preViolationNotes : (violationNotes || (resolvedCondition === "good" ? "Returned safely in good condition." : (resolvedCondition === "lost" ? "Returned with lost equipment." : "Returned with damaged equipment."))),
      evidence_photos: isPreUse ? preEvidencePhoto : evidencePhoto,
      evidence_photo: isPreUse ? preEvidencePhoto : evidencePhoto,
      evidence_image: isPreUse ? preEvidencePhoto : evidencePhoto,
      assigned_units: assignedUnitSelections,
      unit_conditions: normalizedConditions,
    };

    try {
      localStorage.setItem(`fsuu_inspection_${inspectionType}_eb_${selected.id}`, JSON.stringify(payload));
    } catch {}
    
    try {
      await api.post("/inspections", payload);

      // Instantly sync physical units in Manage Equipments & Inventory
      if (!isPreUse) {
        Object.entries(normalizedConditions).forEach(([bCode, condVal]) => {
          const condStr = String(condVal).toLowerCase();
          const isLost = condStr === "lost";
          const isDamaged = condStr === "damaged";
          const newStatus = isLost ? "lost" : (isDamaged ? "damaged" : "available");
          const newCondition = isLost ? "Lost" : (isDamaged ? "Damaged" : "Good");

          const matchedUnit = (physicalUnits || []).find(u => 
            String(u.barcode || u.id).trim().toUpperCase() === String(bCode).trim().toUpperCase()
          );

          if (matchedUnit?.id) {
            api.put(`/general/equipment-units/${matchedUnit.id}`, {
              status: newStatus,
              condition: newCondition,
            }).catch(() => {});
          }
        });
      }

      const successMsg = isPreUse ? "Pre-release inspection stored." : "Post-use equipment inspection stored.";
      setInspectionSuccessMsg(successMsg);
      notify.success("Inspection Saved", isPreUse ? "Pre-release equipment inspection record has been saved successfully." : "Post-use equipment inspection record has been saved successfully.");
      
      // Update baseline state so hasInspectionChanges evaluates to false and Save button disappears
      setInitialPostState({
        status: (activeInspStatus === "lost" || hasLostUnit || hasDamagedUnit) ? "violation" : activeInspStatus,
        timeliness: timeliness,
        notes: isPreUse ? preViolationNotes : (violationNotes || ""),
        conditions: JSON.stringify(rawConditions || {}),
        photos: JSON.stringify((isPreUse ? preEvidencePhoto : evidencePhoto) || [])
      });
      setTimeout(() => setInspectionSuccessMsg(null), 3000);
    } catch {
      setInspectionSuccessMsg("Inspection record saved.");
      notify.success("Inspection Saved", "Equipment inspection record has been saved successfully.");
      setInitialPostState({
        status: activeInspStatus === "lost" ? "violation" : activeInspStatus,
        timeliness: timeliness,
        notes: isPreUse ? preViolationNotes : (violationNotes || ""),
        conditions: JSON.stringify(rawConditions || {}),
        photos: JSON.stringify((isPreUse ? preEvidencePhoto : evidencePhoto) || [])
      });
      setTimeout(() => setInspectionSuccessMsg(null), 3000);
    } finally {
      setSavingInspection(false);
    }
  };

  const handleReleaseOngoing = async () => {
    // Date guard: Cannot release equipment until scheduled borrow date arrives
    const rawBorrowDate = selected?.date_of_usage 
      || selected?.date_of_use 
      || selected?.borrow_date 
      || (selected?.start_datetime ? selected.start_datetime.slice(0, 10) : null);
    const scheduledBorrowDate = rawBorrowDate ? String(rawBorrowDate).slice(0, 10) : null;
    const today = getTodayISO();
    if (scheduledBorrowDate && scheduledBorrowDate > today && !isSuperAdmin) {
      notify.error(
        "Cannot Release Early",
        `Equipment borrowing is scheduled for ${scheduledBorrowDate}. Equipment cannot be released until the scheduled date arrives.`
      );
      return;
    }

    // Check if any assigned unit or linked built-in component is damaged or lost
    const hasCompromisedUnit = Object.values(assignedUnitSelections || {}).some((bCode) => {
      if (!bCode || bCode === "—") return false;
      const cleanCode = String(bCode).trim().toUpperCase();
      return compromisedUnitKeys.has(cleanCode);
    });
    if (hasCompromisedUnit) {
      notify.error(
        "Cannot Release Equipment",
        "One or more assigned units or linked built-in components are damaged or lost. The equipment cannot be released until the damaged component or unit is replaced."
      );
      return;
    }

    if (setActionLoading && selected?.id) {
      setActionLoading(`${selected.id}-ongoing`);
    }

    // Clear any stale post-use cache since equipment is newly being released now
    try {
      localStorage.removeItem(`fsuu_inspection_post_use_eb_${selected.id}`);
    } catch {}
    setUnitReturnedConditions({});
    setInspectionStatus("clean");

    // Automatically save pre-release inspection before marking as ongoing
    try {
      await handleSaveInspection(null, "pre_use");
    } catch {}
    handleAction(selected.id, "ongoing");
  };

  const handleDoneComplete = async () => {
    if (setActionLoading && selected?.id) {
      setActionLoading(`${selected.id}-complete`);
    }

    const normalizedConditions = normalizeUnitConditions(unitReturnedConditions, assignedUnitSelections);
    const hasLostUnit = Object.values(normalizedConditions || {}).some(v => String(v).toLowerCase() === "lost");
    const hasDamagedUnit = Object.values(normalizedConditions || {}).some(v => String(v).toLowerCase() === "damaged");
    const isLost = inspectionStatus === "lost" || hasLostUnit;
    const isDamaged = inspectionStatus === "violation" || hasDamagedUnit;
    const finalCond = isLost ? "lost" : (isDamaged ? "damaged" : "good");

    if (isPostUseEligible) {
      // Persist inspection silently in background
      api.post("/inspections", {
        inspectable_type: "equipment_borrow",
        inspectable_id: selected.id,
        inspection_type: "post_use",
        condition: finalCond,
        timeliness: timeliness,
        notes: violationNotes || (finalCond === "good" ? "Returned safely in good condition." : (finalCond === "lost" ? "Returned with lost equipment." : "Returned with damaged equipment.")),
        evidence_photos: evidencePhoto,
        evidence_photo: evidencePhoto,
        evidence_image: evidencePhoto,
        assigned_units: assignedUnitSelections,
        unit_conditions: normalizedConditions,
      }).catch(() => {});
    }

    try {
      const dbUpdatePromises = [];

      // Save assigned_units to equipment_borrow record in database
      dbUpdatePromises.push(
        api.put(`/avr-equipment-borrowings/${selected.id}/assign-units`, { assigned_units: assignedUnitSelections }).catch(() => {})
      );

      categoriesToRender.forEach((catObj, catIdx) => {
        const catName = catObj.category;
        const reqQty = parseInt(catObj.quantity, 10) || 1;

        for (let uIdx = 0; uIdx < reqQty; uIdx++) {
          const idxKey = `${catIdx}-${uIdx}`;
          const catKey = `${catName}-${uIdx}`;
          const bCode = (assignedUnitSelections[idxKey] || assignedUnitSelections[catKey]) ? String(assignedUnitSelections[idxKey] || assignedUnitSelections[catKey]).trim() : "";
          const condChoice = normalizedConditions[bCode] || unitReturnedConditions[idxKey] || unitReturnedConditions[catKey] || "Good";

          if (bCode) {
            const condNormalized = condChoice === "Lost" ? "Lost" : (condChoice === "Damaged" ? "Damaged" : "Good");
            const newStatus = condNormalized === "Lost" ? "lost" : (condNormalized === "Damaged" ? "damaged" : "available");
            const newCondition = condNormalized;

            const dbUnit = (physicalUnits || []).find(u => String(u.barcode || u.id).trim() === bCode);
            const unitDbId = dbUnit?.id && Number.isFinite(Number(dbUnit.id)) ? Number(dbUnit.id) : null;

            if (unitDbId) {
              dbUpdatePromises.push(
                api.put(`/general/equipment-units/${unitDbId}`, {
                  status: newStatus,
                  condition: newCondition,
                }).catch(err => {
                  console.warn(`[EquipBorrow] Failed to update unit ${unitDbId} (${bCode}):`, err?.response?.data || err.message);
                })
              );
            } else if (bCode) {
              dbUpdatePromises.push(
                api.get("/general/equipment-units").then(res => {
                  const units = Array.isArray(res.data) ? res.data : [];
                  const fresh = units.find(u => String(u.barcode || "").trim() === bCode);
                  if (fresh?.id) {
                    return api.put(`/general/equipment-units/${fresh.id}`, {
                      status: newStatus,
                      condition: newCondition,
                    });
                  }
                }).catch(() => {})
              );
            }
          } else if (condChoice === "Damaged" || condChoice === "Lost") {
            const cleanCatName = String(catName).toLowerCase();
            const matchedType = dbEquipmentTypes.find(t => 
              String(t.eq_name || t.name || t.category || "").toLowerCase() === cleanCatName
            );
            
            if (matchedType && matchedType.id) {
              dbUpdatePromises.push(
                api.get(`/general/equipment-types/${matchedType.id}`).then(res => {
                  const curr = res.data;
                  let damageIncr = condChoice === "Damaged" ? 1 : 0;
                  let lostIncr = condChoice === "Lost" ? 1 : 0;
                  
                  return api.put(`/general/equipment-types/${matchedType.id}`, {
                    available_count: Math.max(0, (curr.available_count || curr.present_count || curr.total_quantity || 1) - 1),
                    damaged_count: (curr.damaged_count || 0) + damageIncr,
                    lost_count: (curr.lost_count || 0) + lostIncr,
                    office_id: curr.office_id,
                    eq_name: curr.eq_name || curr.name,
                    eq_type: curr.eq_type || curr.category,
                    total_quantity: curr.total_quantity,
                    status: curr.status,
                  });
                }).catch(err => console.warn(`Failed to update abstract unit damage/loss for ${catName}:`, err))
              );
            }
          }
        }
      });

      // Sync every physical unit in normalizedConditions (both main physical units & linked built-in units)
      Object.entries(normalizedConditions || {}).forEach(([bCode, condChoice]) => {
        if (!bCode || bCode === "—") return;
        const condNormalized = condChoice === "Lost" ? "Lost" : (condChoice === "Damaged" ? "Damaged" : "Good");
        const newStatus = condNormalized === "Lost" ? "lost" : (condNormalized === "Damaged" ? "damaged" : "available");
        const newCondition = condNormalized;

        const dbUnit = (physicalUnits || []).find(u => 
          String(u.barcode || u.id).trim().toUpperCase() === String(bCode).trim().toUpperCase()
        );
        const unitDbId = dbUnit?.id && Number.isFinite(Number(dbUnit.id)) ? Number(dbUnit.id) : null;

        if (unitDbId) {
          dbUpdatePromises.push(
            api.put(`/general/equipment-units/${unitDbId}`, {
              status: newStatus,
              condition: newCondition,
            }).catch(err => {
              console.warn(`[EquipBorrow] Failed to update unit ${unitDbId} (${bCode}):`, err?.response?.data || err.message);
            })
          );
        }
      });

      // Wait for all DB updates
      await Promise.allSettled(dbUpdatePromises);
    } catch {}

    handleAction(selected.id, "complete", {
      assigned_units: assignedUnitSelections,
      unit_conditions: normalizedConditions,
      condition: finalCond,
      inspection_status: isLost ? "lost" : (isDamaged ? "violation" : "clean"),
      timeliness: timeliness,
      notes: violationNotes || (finalCond === "good" ? "Returned safely in good condition." : (finalCond === "lost" ? "Returned with lost equipment." : "Returned with damaged equipment."))
    });
  };

  if (!selected) return null;

  const contentNode = (
    <div className={isPage ? "bg-white dark:bg-slate-900/80 rounded-2xl border border-slate-200 dark:border-blue-900/50 shadow-sm w-full flex flex-col text-slate-800 dark:text-slate-200 overflow-hidden" : "bg-white dark:bg-slate-900/80 rounded-none sm:rounded-2xl border-0 sm:border border-slate-200 dark:border-blue-900/50 shadow-sm w-full max-w-5xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden text-slate-800 dark:text-slate-200"}>

      <EquipBorrowHeader
        selected={selected}
        currentStatus={headerStatus}
        setSelected={setSelected}
        setShowNotifyModal={setShowNotifyModal}
        formatDateTimeFiled={formatDateTimeFiled}
        resendLoading={resendLoading}
        resendMsg={resendMsg}
        handleResendEmail={handleResendEmail}
        smsLoading={smsLoading}
        smsMsg={smsMsg}
        handleSendOverdueSms={handleSendOverdueSms}
        handleSendReturnReminder={handleSendReturnReminder}
        isOngoing={isOngoing}
        isApproved={isApproved}
        timeliness={timeliness}
        onCloseOrBack={handleCloseOrBack}
        isPage={isPage}
      />

      {/* Modal/Page Body: Organized in Top Details & Side Assignment, Bottom Side-by-Side Inspection */}
      <div className={isPage ? "p-6 text-xs space-y-6 flex-1" : "overflow-y-auto flex-1 p-6 text-xs space-y-6"}>

          {/* TOP ROW (Side-by-Side): Left = Borrowing Details & Equipment Items | Right = Equipment Unit Assignment */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Left: Requestor Details & Equipment Categories with Qty Borrowed */}
            <div className="lg:col-span-6 space-y-4">
              
              {/* Requestor & Schedule Information */}
              <div className="bg-slate-50/80 dark:bg-slate-900/80 border border-slate-200/90 dark:border-blue-900/50 rounded-2xl p-4 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
                  <span className="text-[11px] font-extrabold text-slate-800 dark:text-white uppercase tracking-wider">
                    Borrowing Request Details
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700">
                    ID: #{selected.id}
                  </span>
                </div>
                
                <div className="grid grid-cols-3 py-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Requestor</span>
                  <span className="col-span-2 font-extrabold text-slate-900 dark:text-white">{[selected.first_name, selected.middle_name, selected.last_name, selected.suffix].filter(Boolean).join(" ").trim() || selected.requestor_name || selected.filer_name || selected.requestor || "FSUU Filer"}</span>
                </div>
                <div className="grid grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Identity</span>
                  <span className="col-span-2 font-extrabold capitalize text-slate-900 dark:text-white">{selected.requestor_identity_type || selected.identity_type || selected.identity || "Student"}</span>
                </div>
                <div className="grid grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Department</span>
                  <span className="col-span-2 font-extrabold text-slate-900 dark:text-white">{selected.requestor_program_office || selected.program_office || selected.department || "Academic Dept"}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800 gap-1">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Contact</span>
                  <div className="sm:col-span-2 flex items-center gap-1.5 flex-wrap">
                    <span className="font-extrabold text-slate-900 dark:text-white font-mono">
                      {formatPhilippineNumber(selected.requestor_contact_number || selected.contact_number || selected.contact_no) || "—"}
                    </span>
                    {(selected.is_phone_verified ?? true) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0" title="Contact phone number verified via SMS OTP">
                        <CheckCircle2 size={11} className="text-emerald-600 dark:text-emerald-400" />
                        Verified
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800 gap-1">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Email</span>
                  <div className="sm:col-span-2 flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-800 dark:text-slate-200 break-all">{selected.requestor_email || selected.email_address || selected.email || "—"}</span>
                    {(selected.is_email_verified) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0" title="Email address verified via OTP">
                        <CheckCircle2 size={11} className="text-emerald-600 dark:text-emerald-400" />
                        Verified
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Usage Schedule</span>
                  <span className="col-span-2 font-extrabold text-slate-900 dark:text-white">
                    {formatDate(selected.date_of_usage || selected.start_datetime || selected.date)} ({formatTimeRange12(selected.time_start || selected.start_datetime, selected.time_end || selected.end_datetime)})
                  </span>
                </div>
                <div className="grid grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Place of Use</span>
                  <div className="col-span-2 flex items-center gap-2">
                    <span className="font-bold text-slate-800 dark:text-slate-200">{selected.place_of_use || "Main Campus"}</span>
                    {(selected.used_inside_campus === false || selected.used_inside_campus === 0 || String(selected.place_of_use || '').toLowerCase().includes('outside')) && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-extrabold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Outside Campus
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 py-1 border-t border-slate-200/60 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">Purpose</span>
                  <span className="col-span-2 text-slate-800 dark:text-slate-200 font-bold">{selected.purpose || "Academic / Administrative loan"}</span>
                </div>
              </div>

              {/* Equipment Category with Quantity Borrowed Card */}
              <div className="bg-white dark:bg-slate-900/80 border border-slate-200/90 dark:border-blue-900/50 rounded-2xl p-4 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
                  <span className="text-[11px] font-extrabold text-slate-800 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                    <FileText size={14} className="text-blue-600 dark:text-blue-400" />
                    Equipment Categories &amp; Qty Borrowed
                  </span>
                  <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded-full border border-blue-200 dark:border-blue-800">
                    {categoriesToRender.reduce((sum, c) => sum + (parseInt(c.quantity, 10) || 1), 0)} Total Unit(s)
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {categoriesToRender.map((catItem, cIdx) => {
                    const reqQty = parseInt(catItem.quantity, 10) || 1;
                    const assignedList = [];
                    for (let u = 0; u < reqQty; u++) {
                      const bCode = assignedUnitSelections[`${cIdx}-${u}`] || assignedUnitSelections[`${catItem.category}-${u}`];
                      if (bCode && bCode !== "—") {
                        const match = (physicalUnits || []).find(
                          (unit) => String(unit.barcode || unit.serial_number || unit.code || unit.id).trim().toUpperCase() === String(bCode).trim().toUpperCase()
                        );
                        const rawSeq = match?.seq_no ?? match?.sequence_no;
                        const seqNo = rawSeq !== undefined && rawSeq !== null && String(rawSeq).trim() !== ""
                          ? (String(rawSeq).trim().startsWith("#") ? String(rawSeq).trim() : `#${String(rawSeq).trim()}`)
                          : null;
                        const brand = match?.brand ? String(match.brand).trim() : "";
                        const model = match?.model ? String(match.model).trim() : "";
                        const brandModel = brand && model ? `${brand} • ${model}` : (brand || model || match?.name || "");
                        assignedList.push({
                          slot: u + 1,
                          barcode: bCode,
                          seqNo,
                          seqNum: seqNo ? parseInt(String(seqNo).replace(/\D/g, ""), 10) || Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER,
                          brandModel,
                        });
                      }
                    }
                    assignedList.sort((a, b) => a.seqNum - b.seqNum || a.slot - b.slot);

                    const isRestricted = restrictedCategories.some(
                      (c) => String(c).toLowerCase().trim() === String(catItem.category).toLowerCase().trim()
                    );

                    return (
                      <div key={cIdx} className={`py-2.5 flex items-start justify-between gap-3 transition-all ${isRestricted ? "opacity-60 grayscale bg-slate-200/60 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-300 dark:border-slate-700" : ""}`}>
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`font-extrabold text-xs block ${isRestricted ? "line-through text-slate-500 dark:text-slate-400" : "text-slate-900 dark:text-white"}`}>
                              {catItem.category}
                            </span>
                            {isRestricted && (
                              <span className="px-1.5 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900 text-[9.5px] font-black uppercase tracking-wider">
                                Denied / Not Approved
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">
                            Borrow request specification
                          </span>
                          {catItem.builtInNames && catItem.builtInNames.length > 0 && (
                            <div className="flex items-center flex-wrap gap-1 pt-0.5">
                              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Built-in:</span>
                              {catItem.builtInNames.map((biName, biIdx) => (
                                <span
                                  key={biIdx}
                                  className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-[11px] font-bold border border-blue-200 dark:border-blue-800"
                                >
                                  {biName}
                                </span>
                              ))}
                            </div>
                          )}
                          {assignedList.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Assigned:</span>
                              {assignedList.map((au, aIdx) => (
                                <span
                                  key={aIdx}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs shadow-2xs"
                                >
                                  {au.seqNo && (
                                    <span className="font-mono text-[11px] font-black text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.2 rounded border border-amber-200 dark:border-amber-800/80 shrink-0">
                                      {au.seqNo}
                                    </span>
                                  )}
                                  {au.brandModel && (
                                    <span className="font-bold text-slate-800 dark:text-slate-200 truncate max-w-[140px]">
                                      {au.brandModel}
                                    </span>
                                  )}
                                  <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-1 py-0.2 rounded border border-blue-200 dark:border-blue-800 shrink-0">
                                    {au.barcode}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <span className="font-extrabold text-xs text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded-xl border border-slate-200/80 dark:border-slate-700 shrink-0">
                          Qty: {catItem.quantity}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

            </div>

            {/* Right: EQUIPMENT UNIT ASSIGNMENT */}
            <div className="lg:col-span-6">
              <EquipBorrowUnitAssignment
                selected={selected}
                categoriesToRender={categoriesToRender}
                getAvailableUnitsForCategory={getAvailableUnitsForCategory}
                allUnits={physicalUnits}
                dbEquipmentTypes={dbEquipmentTypes}
                assignedUnitSelections={assignedUnitSelections}
                setAssignedUnitSelections={setAssignedUnitSelections}
                unitReturnedConditions={unitReturnedConditions}
                inspectionStatus={inspectionStatus}
                timeliness={timeliness}
                isApproved={isApproved}
                isPending={isPending}
                isOngoing={isOngoing}
                isCompleted={isCompleted}
                compromisedUnitKeys={compromisedUnitKeys}
                handleAction={(id, action, customData) => action === "ongoing" ? handleReleaseOngoing() : handleAction(id, action, customData)}
                actionLoading={actionLoading}
                loadingUnits={eqLoading}
                isSuperAdmin={isSuperAdmin}
                restrictedCategories={restrictedCategories}
                onToggleRestrictCategory={(isPending || isApproved) && !isOngoing && !isCompleted ? handleToggleRestrictCategory : undefined}
              />
            </div>

          </div>

          {/* BOTTOM ROW: Post-Equipment Return Inspection (Shown when ready for inspection, in inspection, or completed) */}
          {(isCompleted || isInspection || isReadyForPostInspection) ? (
            <div className="pt-2 border-t border-slate-200 animate-in fade-in space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="text-xs font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
                  <FileText size={15} className="text-blue-600" />
                </span>
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Check item condition &amp; return timeliness
                </span>
              </div>
              
              {(() => {
                return (
                  <EquipBorrowInspectionForm
                    isPreRelease={false}
                    inspectionStatus={inspectionStatus}
                    setInspectionStatus={setInspectionStatus}
                    timeliness={timeliness}
                    setTimeliness={setTimeliness}
                    categoriesToRender={categoriesToRender}
                    assignedUnitSelections={assignedUnitSelections}
                    physicalUnits={physicalUnits}
                    dbEquipmentTypes={dbEquipmentTypes}
                    unitReturnedConditions={unitReturnedConditions}
                    setUnitReturnedConditions={setUnitReturnedConditions}
                    violationNotes={violationNotes}
                    setViolationNotes={setViolationNotes}
                    evidencePhoto={evidencePhoto}
                    setEvidencePhoto={setEvidencePhoto}
                    onPreviewPhoto={(url) => setFullImageModal(url)}
                    savingInspection={savingInspection}
                    handleSaveInspection={(e) => handleSaveInspection(e, "post_use")}
                    inspectionSuccessMsg={inspectionSuccessMsg}
                    readOnly={isCompleted}
                    hasChanges={hasInspectionChanges}
                    scheduledDate={selected.date_of_usage || selected.start_datetime}
                    scheduledTime={selected.time_end || selected.end_datetime}
                    minutesLate={selected.minutes_late || selected.inspection?.minutes_late || 0}
                  />
                );
              })()}
            </div>
          ) : isOngoing ? (
            <div className="pt-2 border-t border-slate-200 dark:border-blue-900/50">
              <div className="p-6 bg-slate-50/80 dark:bg-slate-900/80 border border-slate-200/90 dark:border-blue-900/50 rounded-2xl text-center space-y-3 flex flex-col items-center justify-center min-h-[160px] shadow-2xs">
                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <Play size={20} className="fill-blue-600 ml-0.5" />
                </div>
                <div className="space-y-1">
                  <h5 className="font-extrabold text-slate-900 dark:text-white text-sm">Equipment Currently In-Use</h5>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium max-w-md mx-auto">
                    Borrower is currently utilizing the released items. When the items are returned, click <span className="font-bold text-slate-700 dark:text-slate-300">Return Equipment</span> below to inspect and complete check-in.
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          {isCancelledOrRejected && (
            <div className="pt-2 border-t border-slate-200 dark:border-blue-900/50">
              <div className="p-4 bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-2xl flex items-start gap-3 shadow-2xs">
                <div className="p-2 bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-400 rounded-xl shrink-0">
                  <AlertCircle size={20} />
                </div>
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black uppercase tracking-wider text-rose-800 dark:text-rose-300">
                      {currentStatus.includes("reject") ? "Equipment Borrowing Rejected" : "Equipment Borrowing Cancelled"}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400 leading-relaxed">
                    This equipment loan was {currentStatus.includes("reject") ? "rejected" : "cancelled"}. No physical check-out or post-inspection is required.
                  </p>
                  <div className="mt-2 text-xs font-bold text-rose-900 dark:text-rose-200 bg-white/95 dark:bg-slate-900/90 p-3 rounded-xl border border-rose-200 dark:border-rose-900/50 shadow-2xs space-y-1">
                    <span className="text-[11px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 block">
                      Reason:
                    </span>
                    <p className="font-semibold text-slate-800 dark:text-slate-200 leading-relaxed text-xs whitespace-pre-wrap">
                      {selected.rejection_reason || selected.remarks || selected.comments || "No specific reason provided."}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Modal/Page Footer: Action Buttons with Vivid Hover Colors */}
        <div className={`px-6 py-4 bg-white dark:bg-slate-900/80 border-t border-slate-200 dark:border-blue-900/50 flex items-center justify-end gap-3 shrink-0 ${isPage ? 'rounded-b-2xl' : ''}`}>
          {isPending ? (
            <div className="flex items-center gap-2.5 flex-wrap justify-between w-full">
              {!canApprove ? (
                <div className="flex items-center gap-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 px-3 py-1.5 rounded-xl text-xs text-amber-900 dark:text-amber-200 shadow-2xs">
                  <ShieldAlert size={14} className="text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="text-[11px] leading-tight">
                    <strong>Awaiting Custodian Approval:</strong> Your account does not have approval permissions. Only authorized Staff or Super Admin can approve.
                  </span>
                </div>
              ) : <div />}

              <div className="flex items-center gap-2 flex-wrap ml-auto justify-end">
                {!canApprove ? (
                  <button
                    type="button"
                    onClick={handleNotifyUrgent}
                    disabled={notifyingUrgent}
                    className="px-4 py-2.5 bg-amber-700 hover:bg-amber-800 active:bg-amber-900 text-white font-extrabold text-xs rounded-xl shadow-xs transition-all duration-150 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    title="Dispatch urgent approval alert to Staff and Super Admin"
                  >
                    {notifyingUrgent ? <Loader2 size={14} className="animate-spin" /> : <BellRing size={14} />}
                    <span>Request Urgent Approval</span>
                  </button>
                ) : (
                  <>
                    {canReject && (
                      <button
                        type="button"
                        onClick={() => {
                          setRejectionRemarks("");
                          setShowRejectModal(true);
                        }}
                        disabled={!!actionLoading}
                        className="px-6 py-2 bg-rose-50 hover:bg-rose-600 dark:bg-rose-950/60 dark:hover:bg-rose-700 text-rose-700 hover:text-white dark:text-rose-300 border border-rose-200 hover:border-rose-600 dark:border-rose-900 font-bold text-xs rounded-lg shadow-2xs transition-all duration-150 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {actionLoading === `${selected.id}-reject` ? <Loader2 size={14} className="animate-spin" /> : null}
                        Reject Borrowing
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleAction(selected.id, "approve", { restricted_equipment: restrictedCategories })}
                      disabled={!!actionLoading}
                      className="px-6 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-extrabold text-xs rounded-lg shadow-2xs transition-all duration-150 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {actionLoading === `${selected.id}-approve` ? <Loader2 size={14} className="animate-spin" /> : null}
                      Approve
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap justify-end">
              {isApproved && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelRemarks("");
                    setShowCancelApprovedModal(true);
                  }}
                  disabled={!!actionLoading}
                  className="px-4 py-2.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 hover:border-rose-600 dark:bg-rose-950/60 dark:hover:bg-rose-600 dark:text-rose-300 dark:hover:text-white dark:border-rose-900/60 font-bold text-xs rounded-xl shadow-2xs transition-all duration-150 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  title="Cancel this approved borrowing request"
                >
                  <Ban size={13} />
                  <span>Cancel Borrowing</span>
                </button>
              )}
              {isOngoing && !isInspection && !isReadyForPostInspection && !isCompleted && (
                <>
                  {!isInspectionReady && (
                    <button
                      type="button"
                      onClick={() => setShowEarlyReturnModal(true)}
                      disabled={startingInspection || !!actionLoading}
                      className="px-4 py-2.5 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 hover:border-blue-600 dark:bg-blue-950/60 dark:hover:bg-blue-600 dark:text-blue-300 dark:hover:text-white dark:border-blue-900/60 font-extrabold text-xs rounded-xl shadow-2xs transition-all duration-150 cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Return equipment & begin return inspection"
                    >
                      {startingInspection ? (
                        <>
                          <Loader2 size={13} className="animate-spin" />
                          <span>Returning...</span>
                        </>
                      ) : (
                        <>
                          <PackageCheck size={14} />
                          <span>Return</span>
                        </>
                      )}
                    </button>
                  )}



                  <button
                    type="button"
                    onClick={() => handleStartInspection()}
                    disabled={!isInspectionReady || startingInspection}
                    title={!isInspectionReady ? inspectionEligibility.reason : "Return Equipment"}
                    className="px-5 py-2.5 bg-amber-700 hover:bg-amber-800 active:bg-amber-900 dark:bg-amber-600 dark:hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all duration-150 cursor-pointer"
                  >
                    {startingInspection ? (
                      <>
                        <Loader2 size={13} className="animate-spin" />
                        <span>Opening Return...</span>
                      </>
                    ) : (
                      <>
                        <PackageCheck size={14} />
                        <span>Return Equipment</span>
                      </>
                    )}
                  </button>
                </>
              )}
              {(isInspection || isReadyForPostInspection) && !isCompleted && Boolean(initialPostState) && (
                <button
                  type="button"
                  onClick={() => setShowCompleteConfirmModal(true)}
                  disabled={!!actionLoading || hasInspectionChanges}
                  title={hasInspectionChanges ? "Save the inspection record before completing this borrowing" : undefined}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all duration-150 cursor-pointer"
                >
                  {actionLoading === `${selected.id}-complete` || actionLoading === "complete" ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Completing...</span>
                    </>
                  ) : (
                    <>
                      <Check size={14} />
                      <span>Complete</span>
                    </>
                  )}
                </button>
              )}
              {(!isPage || (!isApproved && !isOngoing && !isInspection && !isReadyForPostInspection)) && (
                <button
                  type="button"
                  onClick={handleCloseOrBack}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold transition-all duration-150 cursor-pointer"
                >
                  {isPage ? "Back to Equipment Borrowings" : "Close"}
                </button>
              )}
            </div>
          )}
        </div>

      </div>
  );

  const renderModals = () => (
    <>
      {/* Lightbox Modal for Inspection Photos & Attachments */}
      {fullImageModal && (
        <EvidenceLightboxModal
          fullImageModal={fullImageModal}
          setFullImageModal={setFullImageModal}
        />
      )}

      {/* Confirmation Modal for Completing Equipment Borrowing */}
      <ConfirmModal
        open={showCompleteConfirmModal}
        onClose={() => setShowCompleteConfirmModal(false)}
        onConfirm={async () => {
          setShowCompleteConfirmModal(false);
          await handleDoneComplete();
        }}
        variant="confirm"
        title="Complete Equipment Borrowing"
        message="Do you want to complete this equipment borrowing? If confirmed, an official Equipment Clearance Receipt email will be sent to the borrower and the transaction will be moved to the History Log."
        confirmLabel="Yes, Complete"
        cancelLabel="No"
        loading={actionLoading === `${selected.id}-complete` || actionLoading === "complete"}
      />

      {/* Early Inspection Override Confirmation Modal */}
      <ConfirmModal
        open={showEarlyOverrideModal}
        onClose={() => setShowEarlyOverrideModal(false)}
        onConfirm={() => {
          setAdminEarlyOverride(true);
          setShowEarlyOverrideModal(false);
        }}
        variant="shield"
        title="Early Inspection Override"
        message="Return schedule has not yet reached the 30-minute pre-end inspection window. As Super Administrator, do you want to override and start early return inspection now?"
        confirmLabel="Override & Proceed"
        cancelLabel="Cancel"
      />

      {/* Early Equipment Return Confirmation Modal */}
      <ConfirmModal
        open={showEarlyReturnModal}
        onClose={() => setShowEarlyReturnModal(false)}
        onConfirm={async () => {
          try {
            await handleStartInspection({ early_return: true, force: true });
          } finally {
            setShowEarlyReturnModal(false);
          }
        }}
        loading={startingInspection}
        variant="primary"
        title="Return Equipment"
        message={`Has the equipment borrowed by "${selected?.borrower_name || selected?.user?.name || 'the borrower'}" been returned to the AVR for physical condition inspection?`}
        confirmLabel="Return"
        cancelLabel="Cancel"
      />

      {/* Cancel Approved Equipment Borrowing Confirmation Modal */}
      <ConfirmModal
        open={showCancelApprovedModal}
        onClose={() => setShowCancelApprovedModal(false)}
        onConfirm={async () => {
          const finalRemarks = cancelRemarks.trim() || "Approved equipment borrowing cancelled by administrator";
          setShowCancelApprovedModal(false);
          await handleAction(selected?.id, "cancel", { remarks: finalRemarks, rejection_reason: finalRemarks });
        }}
        variant="danger"
        title="Cancel Approved Equipment Borrowing"
        message="Are you sure you want to cancel this approved equipment borrowing? The borrowing request will be cancelled, any assigned equipment units will be released back to inventory, and an update notice will be dispatched."
        confirmLabel="Yes, Cancel Borrowing"
        cancelLabel="Keep Borrowing"
        loading={actionLoading === `${selected?.id}-cancel`}
      >
        <div className="space-y-1.5 mt-1">
          <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
            Cancellation Reason (Optional)
          </label>
          <textarea
            rows={2}
            value={cancelRemarks}
            onChange={(e) => setCancelRemarks(e.target.value)}
            placeholder="e.g., Borrowing cancelled by requestor or department..."
            className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-white focus:outline-none focus:border-rose-500"
          />
        </div>
      </ConfirmModal>

      {/* Reject Equipment Borrowing Confirmation Modal */}
      <ConfirmModal
        open={showRejectModal}
        onClose={() => {
          setShowRejectModal(false);
          setRejectionRemarks("");
        }}
        onConfirm={async () => {
          const finalRemarks = rejectionRemarks.trim() || "Borrowing request rejected by administrator";
          setShowRejectModal(false);
          await handleAction(selected?.id, "reject", { remarks: finalRemarks, rejection_reason: finalRemarks });
        }}
        variant="danger"
        title="Reject Equipment Borrowing Request"
        message="Please provide a clear reason for rejecting this equipment borrowing request so the applicant is informed."
        confirmLabel="Confirm Rejection"
        cancelLabel="Cancel"
        loading={actionLoading === `${selected?.id}-reject`}
        confirmDisabled={!rejectionRemarks.trim()}
      >
        <div className="space-y-2.5 mt-2">
          <span className="text-[11px] font-extrabold uppercase text-slate-500 dark:text-slate-400 tracking-wider block">
            Quick Reason Templates:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {[
              "Insufficient available stock / equipment in maintenance",
              "Missing official faculty / dean endorsement",
              "Borrowing schedule outside facility operating hours",
              "Unreturned overdue equipment on borrower record",
            ].map((tmpl, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setRejectionRemarks(tmpl)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-700 dark:hover:text-rose-300 text-slate-700 dark:text-slate-300 text-[11px] font-semibold border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer text-left"
              >
                {tmpl}
              </button>
            ))}
          </div>

          <div className="pt-1">
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
              Reason for Rejection *
            </label>
            <textarea
              rows={3}
              value={rejectionRemarks}
              onChange={(e) => setRejectionRemarks(e.target.value)}
              placeholder="Explain why this borrowing request was rejected (e.g., Units undergoing routine maintenance, endorsement lacking)..."
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-800 dark:text-white focus:outline-none focus:border-rose-500 leading-relaxed"
            />
          </div>
        </div>
      </ConfirmModal>
    </>
  );

  if (isPage) {
    return (
      <div className="w-full max-w-7xl mx-auto space-y-4 animate-in fade-in duration-150 pb-12">
        {/* Top Page Navigation Bar with Back Button and Breadcrumbs */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCloseOrBack}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer shadow-2xs"
            >
              <ChevronLeft size={16} />
              Back to Equipment Borrowings
            </button>
            <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">|</span>
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Equipment Management</span>
              <span>/</span>
              <span>Borrowings</span>
              <span>/</span>
              <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                {selected?.tracking_number?.reference_code || selected?.reference_code || `EQ-${selected?.id}`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60">
              CITEC Equipment Operations
            </span>
          </div>
        </div>

        {contentNode}
        {renderModals()}
      </div>
    );
  }

  return (
    <div role="dialog" aria-modal="true" className="modal-overlay fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-0 sm:p-6 overflow-hidden animate-in fade-in duration-200">
      {contentNode}
      {renderModals()}
    </div>
  );
}
