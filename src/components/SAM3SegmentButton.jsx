import { useState, useContext, useRef, useEffect } from 'react';
import * as cornerstone from '@cornerstonejs/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Brain, Loader2, MousePointer2, Plus, Trash2, Check, Eye, EyeOff } from 'lucide-react';
import { DataContext } from '../context/DataContext';
import { addTextPrompt, addPoint, clearPoints, stopSession, removeObject, propagateSession, startSession } from '@/utils/sam3_api_client';
import { ensureR2AccessToken } from '@/lib/r2Access';
import { toast } from 'sonner';

function currentWindowHU(viewport) {
  try {
    const { voiRange } = viewport.getProperties?.() || {};
    if (!voiRange) return null;
    const imageId = viewport.getCurrentImageId?.();
    const image = imageId ? cornerstone.cache.getImage(imageId) : null;
    const level = cornerstone.utilities.windowLevel.toWindowLevel(voiRange.lower, voiRange.upper);
    let windowWidth = level.windowWidth;
    let windowCenter = level.windowCenter;
    // Prescaled pixels are already Hounsfield units, and the viewer window is in that space.
    if (!image?.preScale?.scaled) {
      const slope = Number(image?.slope ?? 1) || 1;
      const intercept = Number(image?.intercept ?? 0) || 0;
      windowWidth *= slope;
      windowCenter = windowCenter * slope + intercept;
    }
    if (!Number.isFinite(windowWidth) || !Number.isFinite(windowCenter) || windowWidth <= 0) return null;
    return { windowCenter, windowWidth };
  } catch {
    return null;
  }
}

export default function SAM3SegmentButton() {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [propagating, setPropagating] = useState(false);
  const [result, setResult] = useState(null);
  
  // Session state (Always On)
  const [sessionId, setSessionId] = useState(null);
  const [isRefining, setIsRefining] = useState(false);
  const [maskVisible, setMaskVisible] = useState(true);
  
  // Multi-object state
  const [objects, setObjects] = useState([{ id: 1, name: 'Object 1', color: '#00ff00' }]);
  const [currentObjId, setCurrentObjId] = useState(1);
  const [markers, setMarkers] = useState([]); 
  const [pendingChanges, setPendingChanges] = useState(false);
  
  // Refs for event listeners to access latest state
  const markersRef = useRef(markers);
  const objectsRef = useRef(objects);
  const resultRef = useRef(result);
  const sessionIdRef = useRef(sessionId);
  const currentObjIdRef = useRef(currentObjId);
  const maskVisibleRef = useRef(true);
  const refineChain = useRef(Promise.resolve());
  const applyMarkersRef = useRef(async () => {});
  
  useEffect(() => { markersRef.current = markers; }, [markers]);
  useEffect(() => { objectsRef.current = objects; }, [objects]);
  useEffect(() => { resultRef.current = result; }, [result]);
  useEffect(() => { sessionIdRef.current = sessionId; }, [sessionId]);
  useEffect(() => { currentObjIdRef.current = currentObjId; }, [currentObjId]);
  useEffect(() => { maskVisibleRef.current = maskVisible; }, [maskVisible]);
  
  const { renderingEngine } = useContext(DataContext).data;
  
  // Define available colors for objects
  const OBJECT_COLORS = [
    '#00ff00', '#00ffff', '#ff0000', '#ffff00', '#ff00ff', '#ffa500'
  ];

  // Helper to get color for object ID
  const getObjectColor = (objId) => {
    const obj = objectsRef.current.find(o => o.id === objId); // Use ref
    return obj ? obj.color : OBJECT_COLORS[(objId - 1) % OBJECT_COLORS.length];
  };

  const drawMaskOverlay = async (viewport, masks, boxes, objIds, imageIds, currentImageId) => {
    const element = viewport.element;
    if (!element) return;

    // Reset overlay data structure
    element.sam3SeriesData = {
      masks: masks, 
      boxes: boxes,
      objIds: objIds,
      imageIds: imageIds,
      isSeries: !!imageIds
    };

    const decodeMask = (base64Mask) => {
      return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = `data:image/png;base64,${base64Mask}`;
      });
    };

    if (!element.sam3MaskCache) element.sam3MaskCache = new Map();

    const colorizeMask = async (base64Mask, colorHex) => {
      const key = `${colorHex}:${base64Mask}`;
      const cached = element.sam3MaskCache.get(key);
      if (cached) return cached;
      const maskImg = await decodeMask(base64Mask);
      const colored = document.createElement('canvas');
      colored.width = maskImg.width;
      colored.height = maskImg.height;
      const ctx = colored.getContext('2d');
      ctx.drawImage(maskImg, 0, 0);
      const imgData = ctx.getImageData(0, 0, colored.width, colored.height);
      const data = imgData.data;
      const r = parseInt(colorHex.slice(1, 3), 16);
      const g = parseInt(colorHex.slice(3, 5), 16);
      const b = parseInt(colorHex.slice(5, 7), 16);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 10) {
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 120;
        } else {
          data[i + 3] = 0;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      element.sam3MaskCache.set(key, colored);
      return colored;
    };

    const renderMasks = async () => {
      const generation = (element.sam3PaintGen || 0) + 1;
      element.sam3PaintGen = generation;
      if (getComputedStyle(element).position === 'static') {
        element.style.position = 'relative';
      }

      const viewW = element.clientWidth;
      const viewH = element.clientHeight;
      if (!viewW || !viewH) return;

      const container = document.createElement('div');
      container.className = 'sam3-overlay';
      Object.assign(container.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '1000'
      });

      const commit = () => {
        if (element.sam3PaintGen !== generation) return;
        const previous = [...element.querySelectorAll(':scope > .sam3-overlay')];
        element.appendChild(container);
        previous.forEach(node => node.remove());
      };

      const imageData = viewport.getImageData();
      const { direction, spacing, origin } = imageData;

      const getCanvasCoord = (x, y) => {
        const world = [
          origin[0] + x * spacing[0] * direction[0] + y * spacing[1] * direction[3],
          origin[1] + x * spacing[0] * direction[1] + y * spacing[1] * direction[4],
          origin[2] + x * spacing[0] * direction[2] + y * spacing[1] * direction[5]
        ];
        return viewport.worldToCanvas(world);
      };

      // 1. Render Markers for Current Frame (Use REF for latest markers)
      const currentId = viewport.getCurrentImageId();
      let currentFrameIdx = 0;
      
      if (element.sam3SeriesData.isSeries && element.sam3SeriesData.imageIds) {
          currentFrameIdx = element.sam3SeriesData.imageIds.indexOf(currentId);
      }
      
      const currentMarkers = markersRef.current.filter(m => m.frameIdx === currentFrameIdx);
      
      currentMarkers.forEach(marker => {
          const [cx, cy] = getCanvasCoord(marker.x, marker.y);
          const markerEl = document.createElement('div');
          
          Object.assign(markerEl.style, {
              position: 'absolute',
              left: `${cx - 4}px`, 
              top: `${cy - 4}px`,
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: marker.label === 1 ? '#00ff00' : '#ff0000', 
              border: `2px solid ${marker.pending ? 'white' : 'black'}`,
              zIndex: '1002'
          });
          container.appendChild(markerEl);
      });

      // 2. Render Masks
      let maskIndex = -1;
      if (element.sam3SeriesData.isSeries) {
        maskIndex = element.sam3SeriesData.imageIds.indexOf(currentId);
      } else {
        maskIndex = element.sam3SeriesData.imageIds && element.sam3SeriesData.imageIds[0] === currentId ? 0 : -1;
      }

      const maskEntry = maskIndex === -1 ? null : element.sam3SeriesData.masks[maskIndex];
      const objIdEntry = element.sam3SeriesData.objIds ? element.sam3SeriesData.objIds[maskIndex] : [1];
      const masksToRender = Array.isArray(maskEntry) ? maskEntry : (maskEntry ? [maskEntry] : []);
      const objIdsToRender = Array.isArray(objIdEntry) ? objIdEntry : [1];

      if (!maskVisibleRef.current || masksToRender.length === 0) {
        commit();
        return;
      }

      try {
        const coloredMasks = [];
        for (let idx = 0; idx < masksToRender.length; idx++) {
          const maskBase64 = masksToRender[idx];
          if (!maskBase64) {
            coloredMasks.push(null);
            continue;
          }
          const objId = objIdsToRender[idx] || 1;
          coloredMasks.push(await colorizeMask(maskBase64, getObjectColor(objId)));
        }
        if (element.sam3PaintGen !== generation || !maskVisibleRef.current) {
          if (element.sam3PaintGen === generation) commit();
          return;
        }

        coloredMasks.forEach((colored, idx) => {
          if (!colored) return;
          const maskCanvas = document.createElement('canvas');
          maskCanvas.className = 'sam3-mask';
          maskCanvas.width = viewW;
          maskCanvas.height = viewH;
          Object.assign(maskCanvas.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '100%',
            height: '100%',
            zIndex: (1000 + idx).toString()
          });
          const imgW = colored.width;
          const imgH = colored.height;
          const topLeftCanvas = getCanvasCoord(0.5, 0.5);
          const topRightCanvas = getCanvasCoord(imgW - 0.5, 0.5);
          const bottomLeftCanvas = getCanvasCoord(0.5, imgH - 0.5);
          maskCanvas.getContext('2d').drawImage(
            colored,
            0,
            0,
            imgW,
            imgH,
            topLeftCanvas[0],
            topLeftCanvas[1],
            topRightCanvas[0] - topLeftCanvas[0],
            bottomLeftCanvas[1] - topLeftCanvas[1]
          );
          container.appendChild(maskCanvas);
        });
        commit();
      } catch (e) {
        console.error('Error rendering masks:', e);
      }
    };

    let scheduled = false;
    const handleRender = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        renderMasks();
      });
    };

    if (element.sam3RenderHandler) {
        element.removeEventListener('cornerstoneimagerendered', element.sam3RenderHandler);
        element.removeEventListener('CORNERSTONE_IMAGE_RENDERED', element.sam3RenderHandler);
    }
    
    element.sam3RenderHandler = handleRender;
    element.addEventListener('cornerstoneimagerendered', handleRender);
    element.addEventListener('CORNERSTONE_IMAGE_RENDERED', handleRender);
  };

  applyMarkersRef.current = (frameIdx, objId = currentObjIdRef.current, options = {}) => {
    const session = sessionIdRef.current;
    if (!session) return Promise.resolve();
    const run = async () => {
      const frameMarkers = markersRef.current.filter(m => m.frameIdx === frameIdx && m.objId === objId);
      if (!frameMarkers.length) {
        if (options.emptyMessage !== false) {
          toast.error('Left-click includes tissue. Right-click excludes it.');
        }
        return;
      }
      setLoading(true);
      try {
        const response = await addPoint(
          session,
          frameIdx,
          frameMarkers.map(m => [m.x, m.y]),
          frameMarkers.map(m => m.label),
          objId,
          false
        );
        const next = {
          numMasks: response.num_frames,
          type: 'series',
          masks: response.masks_per_frame,
          boxes: response.boxes_per_frame,
          objIds: response.obj_ids_per_frame,
        };
        resultRef.current = next;
        setResult(next);
        updateObjectsFromResponse(next.objIds);
        const viewport = renderingEngine.getViewport('0-vp');
        await drawMaskOverlay(
          viewport,
          next.masks,
          next.boxes,
          next.objIds,
          viewport.getImageIds(),
          viewport.getCurrentImageId()
        );
        setMarkers(prev => prev.map(m => (
          m.frameIdx === frameIdx && m.objId === objId ? { ...m, pending: false } : m
        )));
        markersRef.current = markersRef.current.map(m => (
          m.frameIdx === frameIdx && m.objId === objId ? { ...m, pending: false } : m
        ));
        setPendingChanges(false);
      } catch (err) {
        console.error(err);
        toast.error(err.message || 'Could not update the mask');
      } finally {
        setLoading(false);
      }
    };
    refineChain.current = refineChain.current.catch(() => {}).then(run);
    return refineChain.current;
  };

  const applyResponse = async (response) => {
    const next = {
      numMasks: response.num_frames,
      type: 'series',
      masks: response.masks_per_frame,
      boxes: response.boxes_per_frame,
      objIds: response.obj_ids_per_frame,
    };
    resultRef.current = next;
    setResult(next);
    updateObjectsFromResponse(next.objIds);
    const viewport = renderingEngine?.getViewport('0-vp');
    if (!viewport) return;
    await drawMaskOverlay(
      viewport,
      next.masks,
      next.boxes,
      next.objIds,
      viewport.getImageIds(),
      viewport.getCurrentImageId()
    );
  };

  const undoPointRef = useRef(() => {});
  undoPointRef.current = () => {
    const markers = markersRef.current;
    if (!markers.length || !sessionIdRef.current) return;
    const removed = markers[markers.length - 1];
    const nextMarkers = markers.slice(0, -1);
    markersRef.current = nextMarkers;
    setMarkers(nextMarkers);
    const element = renderingEngine?.getViewport('0-vp')?.element;
    if (element?.sam3RenderHandler) element.sam3RenderHandler();
    const stillThere = nextMarkers.some(m => m.frameIdx === removed.frameIdx && m.objId === removed.objId);
    if (stillThere) {
      applyMarkersRef.current(removed.frameIdx, removed.objId);
      return;
    }
    refineChain.current = refineChain.current.catch(() => {}).then(async () => {
      setLoading(true);
      try {
        const response = await clearPoints(sessionIdRef.current, removed.frameIdx, removed.objId);
        await applyResponse(response);
      } catch (err) {
        console.error(err);
        toast.error(err.message || 'Could not remove the click');
      } finally {
        setLoading(false);
      }
    });
  };

  useEffect(() => {
    if (!sessionId) return undefined;
    const onKeyDown = (event) => {
      if (event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'z') return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
      if (!markersRef.current.length) return;
      event.preventDefault();
      undoPointRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionId]);

  // --- Click Handling for Refinement ---
  useEffect(() => {
    if (!renderingEngine || !sessionId || !isRefining) return;

    const viewport = renderingEngine.getViewport('0-vp');
    if (!viewport) return;
    const element = viewport.element;

    const handleMouseDown = (e) => {
      if (!isRefining) return;
      e.stopPropagation(); 
      e.preventDefault();

      const rect = element.getBoundingClientRect();
      const canvasX = e.clientX - rect.left;
      const canvasY = e.clientY - rect.top;

      const worldCoord = viewport.canvasToWorld([canvasX, canvasY]);
      const imageData = viewport.getImageData();
      const { direction, spacing, origin } = imageData;

      const diff = [
        worldCoord[0] - origin[0],
        worldCoord[1] - origin[1],
        worldCoord[2] - origin[2]
      ];

      const i = (diff[0] * direction[0] + diff[1] * direction[1] + diff[2] * direction[2]) / spacing[0];
      const j = (diff[0] * direction[3] + diff[1] * direction[4] + diff[2] * direction[5]) / spacing[1];

      const x = Math.round(i);
      const y = Math.round(j);

      // Label: Left (0) = Positive (1), Right (2) = Negative (0)
      const label = e.button === 0 ? 1 : 0;
      
      const currentId = viewport.getCurrentImageId();
      const imageIds = viewport.getImageIds();
      const frameIdx = imageIds.indexOf(currentId);
      
      if (frameIdx === -1) return;

      const marker = { x, y, label, frameIdx, objId: currentObjId, pending: true };
      const nextMarkers = [...markersRef.current, marker];
      markersRef.current = nextMarkers;
      setMarkers(nextMarkers);
      setPendingChanges(true);

      if (element.sam3RenderHandler) element.sam3RenderHandler();
      applyMarkersRef.current(frameIdx, currentObjId, { emptyMessage: false });
    };

    const handleContextMenu = (e) => {
      if (isRefining) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation(); // Ensure we block other handlers
      }
    };

    // Use capture: true to intercept before other libraries
    element.addEventListener('mousedown', handleMouseDown, { capture: true });
    element.addEventListener('contextmenu', handleContextMenu, { capture: true });

    return () => {
      element.removeEventListener('mousedown', handleMouseDown, { capture: true });
      element.removeEventListener('contextmenu', handleContextMenu, { capture: true });
    };
  }, [sessionId, isRefining, renderingEngine, currentObjId]);

  const handleSegment = async () => {
    if (!renderingEngine) {
      toast.error('No DICOM loaded');
      return;
    }

    setLoading(true);
    setMaskVisible(true);
    maskVisibleRef.current = true;
    setResult(null);
    setSessionId(null);
    setIsRefining(false);
    setMarkers([]);
    setObjects([{ id: 1, name: `Object 1`, color: OBJECT_COLORS[0] }]);
    setCurrentObjId(1);

    try {
      const viewport = renderingEngine.getViewport('0-vp');
      const currentImageId = viewport.getCurrentImageId();
      const imageIds = viewport.getImageIds();
      const currentFrameIdx = imageIds.indexOf(currentImageId);
      const dicomUrls = imageIds.map(id => id.replace('wadouri:', '').replace('dicomweb:', ''));
      const accessToken = await ensureR2AccessToken();
      const windowing = currentWindowHU(viewport);

      const sessionInfo = await startSession(dicomUrls, {
        accessToken,
        windowCenter: windowing?.windowCenter,
        windowWidth: windowing?.windowWidth,
      });
      const newSessionId = sessionInfo.session_id;
      setSessionId(newSessionId);
      const phrase = prompt.trim();

      if (!phrase) {
        setIsRefining(true);
        await drawMaskOverlay(viewport, [], [], [], imageIds, currentImageId);
        toast.success('Left-click includes tissue. Right-click excludes it.');
        return;
      }

      const result = await addTextPrompt(newSessionId, currentFrameIdx, phrase, false);

      setResult({
        numMasks: result.num_frames,
        type: 'series',
        masks: result.masks_per_frame,
        boxes: result.boxes_per_frame,
        objIds: result.obj_ids_per_frame
      });

      updateObjectsFromResponse(result.obj_ids_per_frame);
      const foundIds = result.obj_ids_per_frame?.[currentFrameIdx];
      if (foundIds?.length) setCurrentObjId(foundIds[0]);
      setIsRefining(true);

      await drawMaskOverlay(viewport, result.masks_per_frame, result.boxes_per_frame, result.obj_ids_per_frame, imageIds, currentImageId);
      toast.success(result.message || `Segmented “${phrase}” on this slice.`);
    } catch (error) {
      console.error('Segmentation error:', error);
      toast.error(`Segmentation failed: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };
  
  const updateObjectsFromResponse = (objIdsPerFrame) => {
      // Collect all unique IDs
      const uniqueIds = new Set();
      if (objIdsPerFrame) {
          objIdsPerFrame.forEach(ids => ids && ids.forEach(id => uniqueIds.add(id)));
      }
      
      setObjects(prev => {
          const next = [...prev];
          uniqueIds.forEach(id => {
              if (!next.find(o => o.id === id)) {
                  next.push({
                      id, 
                      name: `Object ${id}`, 
                      color: OBJECT_COLORS[(id - 1) % OBJECT_COLORS.length]
                  });
              }
          });
          return next;
      });
  };
  
  const handleApplyChanges = async () => {
      const viewport = renderingEngine?.getViewport('0-vp');
      if (!viewport) return;
      const frameIdx = viewport.getImageIds().indexOf(viewport.getCurrentImageId());
      if (frameIdx < 0) return;
      await applyMarkersRef.current(frameIdx, currentObjIdRef.current);
  };
  
  const handlePropagate = async () => {
      if (!sessionId) return;
      
      setPropagating(true);
      try {
          console.log('Propagating session...');
          const result = await propagateSession(sessionId);
          
          setResult({
              ...result,
              masks: result.masks_per_frame,
              boxes: result.boxes_per_frame,
              objIds: result.obj_ids_per_frame,
              type: 'series'
          });
          
          // Redraw overlay for current frame (it might have changed)
          const viewport = renderingEngine.getViewport('0-vp');
          const imageIds = viewport.getImageIds();
          const currentId = viewport.getCurrentImageId();
          await drawMaskOverlay(viewport, result.masks_per_frame, result.boxes_per_frame, result.obj_ids_per_frame, imageIds, currentId);
          
          toast.success(result.message || 'Tracked through the series.');
          
      } catch (err) {
          console.error(err);
          toast.error(err.message || 'Propagation failed');
      } finally {
          setPropagating(false);
      }
  };

  const handleAddObject = () => {
      const newId = Math.max(...objectsRef.current.map(o => o.id), 0) + 1;
      setObjects(prev => [...prev, {
          id: newId,
          name: `Object ${newId}`,
          color: OBJECT_COLORS[(newId - 1) % OBJECT_COLORS.length]
      }]);
      setCurrentObjId(newId);
      toast.success(`Added new object: ${newId}`);
  };
  
  const handleRemoveObject = async (objId) => {
      if (!confirm(`Delete Object ${objId}?`)) return;
      
      setLoading(true);
      try {
          // Remove without implicit propagation (user must click Propagate)
          const result = await removeObject(sessionId, objId, false);
          
          // Update state
          setObjects(prev => prev.filter(o => o.id !== objId));
          if (currentObjId === objId) setCurrentObjId(objectsRef.current[0]?.id || 1);
          
          // Remove markers for this object
          setMarkers(prev => prev.filter(m => m.objId !== objId));
          
          // Update result
          setResult(prev => ({
              ...prev,
              masks: result.masks_per_frame,
              objIds: result.obj_ids_per_frame
          }));
          
          const viewport = renderingEngine.getViewport('0-vp');
          await drawMaskOverlay(viewport, result.masks_per_frame, result.boxes_per_frame, result.obj_ids_per_frame, viewport.getImageIds(), viewport.getCurrentImageId());
          
          toast.success(`Removed Object ${objId} (Click Propagate to update video)`);
      } catch (err) {
          console.error(err);
          toast.error('Failed to remove object');
      } finally {
          setLoading(false);
      }
  };

  const handleStopSession = async () => {
      if (sessionId) {
          await stopSession(sessionId);
          setSessionId(null);
          setIsRefining(false);
          setResult(null);
          setMarkers([]);
          toast.success("Session closed");
          
          // Clear overlay
          const viewport = renderingEngine.getViewport('0-vp');
          if (viewport?.element) {
              viewport.element.querySelectorAll('.sam3-overlay').forEach(el => el.remove());
          }
      }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button className="gap-2 shadow-2xl" variant="default">
          <Brain className="h-4 w-4" />
          SAM
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80" side="bottom" align="end">
        <ScrollArea className="h-auto max-h-[60vh] pr-4"> {/* Dynamic height up to 60vh */}
        <div className="space-y-4">
          <div className="space-y-2">
            <h4 className="font-medium leading-none">Interactive Segmentation</h4>
            <p className="text-sm text-muted-foreground">
              A phrase is optional. You can start from clicks.
            </p>
          </div>
          
          {!sessionId ? (
              <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Prompt</Label>
                    <Input
                      placeholder="Optional, e.g. liver"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      disabled={loading}
                    />
                  </div>
                  {/* Toggle Removed - Always Series Mode */}
                  <div className="text-xs text-muted-foreground mb-2">
                    Set the window you want first. SAM uses that contrast. Soft tissue is the usual CT window.
                  </div>
                  <Button onClick={handleSegment} disabled={loading} className="w-full">
                    {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Start Segmentation
                  </Button>
              </div>
          ) : (
              <div className="space-y-4">
                  <div className="flex items-center justify-between">
                       <h5 className="font-medium">Active Session</h5>
                       <Badge variant={isRefining ? "default" : "outline"}>
                           {isRefining ? "Refine Mode" : "View Mode"}
                       </Badge>
                  </div>

                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      const next = !maskVisibleRef.current;
                      maskVisibleRef.current = next;
                      setMaskVisible(next);
                      const viewport = renderingEngine?.getViewport('0-vp');
                      const element = viewport?.element;
                      if (!element) return;
                      element.querySelectorAll('.sam3-mask').forEach((node) => {
                        node.style.display = next ? '' : 'none';
                      });
                      if (next && element.sam3RenderHandler) element.sam3RenderHandler();
                    }}
                  >
                    {maskVisible ? <EyeOff className="mr-2 h-4 w-4" /> : <Eye className="mr-2 h-4 w-4" />}
                    {maskVisible ? 'Hide mask' : 'Show mask'}
                  </Button>
                  
                  {/* Object List */}
                  <div className="border rounded-md p-2 space-y-2">
                      <div className="flex justify-between items-center text-sm">
                          <span className="font-semibold">Objects</span>
                          <Button size="sm" variant="ghost" onClick={handleAddObject}>
                              <Plus className="h-3 w-3 mr-1" /> Add
                          </Button>
                      </div>
                      <div className="space-y-1">
                          {objects.map(obj => (
                              <div 
                                key={obj.id}
                                className={`flex items-center justify-between p-2 rounded-md cursor-pointer border ${currentObjId === obj.id ? 'bg-accent border-primary' : 'hover:bg-muted border-transparent'}`}
                                onClick={() => setCurrentObjId(obj.id)}
                              >
                                  <div className="flex items-center gap-2">
                                      <div className="w-3 h-3 rounded-full" style={{ background: obj.color }} />
                                      <span className="text-sm">{obj.name}</span>
                                  </div>
                                  {objects.length > 1 && (
                                      <Button size="icon" variant="ghost" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); handleRemoveObject(obj.id); }}>
                                          <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                                      </Button>
                                  )}
                              </div>
                          ))}
                      </div>
                  </div>

                  {/* Actions */}
                  <div className="grid grid-cols-2 gap-2">
                      <Button 
                          variant={isRefining ? "secondary" : "outline"}
                          onClick={() => setIsRefining(!isRefining)}
                      >
                          <MousePointer2 className="mr-2 h-4 w-4" />
                          {isRefining ? 'Exit Refine' : 'Refine'}
                      </Button>
                      
                       <Button 
                          variant={pendingChanges ? "default" : "outline"}
                          onClick={handleApplyChanges}
                          disabled={loading || markers.length === 0}
                      >
                           {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                           Apply Frame
                      </Button>
                  </div>
                  
                  {/* Propagate Button - Manual */}
                  <Button 
                      variant="secondary" 
                      className="w-full mt-2" 
                      onClick={handlePropagate}
                      disabled={propagating || loading}
                  >
                      {propagating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Brain className="mr-2 h-4 w-4" />}
                      Propagate to Video
                  </Button>
                  
                  <Button variant="destructive" onClick={handleStopSession} className="w-full mt-2">
                      Stop Session
                  </Button>

                  {isRefining && (
                       <div className="bg-muted p-2 rounded-md text-xs text-muted-foreground">
                          <p>Left-click includes tissue. Right-click excludes it. The mask updates on this slice. Ctrl+Z or ⌘Z removes the last click.</p>
                          <p>Propagate to Video tracks that mask through the series.</p>
                       </div>
                  )}
              </div>
          )}
        </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
