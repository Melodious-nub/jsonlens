import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import {
  DiffNavigationTarget,
  ExportFormat,
  LensTab,
  SharePayloadInfo,
  ShareTabMode,
  ShortSharePayloadInfo,
} from '../../core/models/json-lens.model';
import { JsonEngineService } from '../../core/services/json-engine.service';
import { DiffService } from '../../core/services/diff.service';
import { ToastService } from '../../core/services/toast.service';
import { StorageService } from '../../core/services/storage.service';
import { ExportService } from '../../core/services/export.service';
import { UrlShareService } from '../../core/services/url-share.service';
import { EditorSettingsService } from '../../core/services/editor-settings.service';
import { formatBytes } from '../../shared/utils/format.util';
import { StatusBarComponent } from '../../shared/components/status-bar/status-bar.component';
import { MonacoEditorComponent } from '../../shared/components/monaco-wrapper/monaco-editor.component';
import { DropZoneDirective } from '../../shared/directives/drop-zone.directive';
import { ClickOutsideDirective } from '../../shared/directives/click-outside.directive';
import { ResizableSplitterDirective } from '../../shared/directives/resizable-splitter.directive';
import { triggerHaptic } from '../../shared/utils/haptics.util';
import { ShareAnchorRect, ShareDialogComponent } from './components/share-dialog/share-dialog.component';
import { ClearConfirmModalComponent } from './components/clear-confirm-modal/clear-confirm-modal.component';
import { ImagePreviewerComponent } from '../../shared/components/image-previewer/image-previewer.component';
import { CodeLensComponent } from './views/code-lens/code-lens.component';
import { TreeLensComponent } from './views/tree-lens/tree-lens.component';
import { TypeLensComponent } from './views/type-lens/type-lens.component';
import { DiffLensComponent } from './views/diff-lens/diff-lens.component';
import {
  LucideAngularModule,
  Code2,
  FolderTree,
  FileCode,
  GitCompare,
  Upload,
  RotateCcw,
  AlignLeft,
  Minimize2,
  Wand2,
  FolderOpen,
  Sparkles,
  Download,
  Share2,
  Trash2,
  Maximize2,
  Columns2,
  QrCode,
  Copy,
  Check,
  X,
  ShieldCheck,
  Link2,
  Eye,
  ChevronRight,
  ChevronLeft,
  ALargeSmall,
  Minus,
  Plus,
} from 'lucide-angular';

@Component({
  selector: 'app-workspace',
  standalone: true,
  imports: [
    StatusBarComponent,
    MonacoEditorComponent,
    DropZoneDirective,
    ClickOutsideDirective,
    ResizableSplitterDirective,
    ShareDialogComponent,
    ClearConfirmModalComponent,
    ImagePreviewerComponent,
    CodeLensComponent,
    TreeLensComponent,
    TypeLensComponent,
    DiffLensComponent,
    LucideAngularModule,
  ],
  templateUrl: './workspace.component.html',
  styleUrl: './workspace.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceComponent {
  readonly engine = inject(JsonEngineService);
  readonly diff = inject(DiffService);
  private readonly toast = inject(ToastService);
  private readonly storage = inject(StorageService);
  private readonly exportService = inject(ExportService);
  private readonly urlShareService = inject(UrlShareService);
  readonly editorSettings = inject(EditorSettingsService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);
  private readonly destroyRef = inject(DestroyRef);

  // Icons
  readonly codeIcon = FileCode;
  readonly treeIcon = FolderTree;
  readonly typeIcon = Code2;
  readonly diffIcon = GitCompare;
  readonly uploadIcon = Upload;
  readonly resetIcon = RotateCcw;
  readonly formatIcon = AlignLeft;
  readonly minifyIcon = Minimize2;
  readonly fixIcon = Wand2;
  readonly folderOpenIcon = FolderOpen;
  readonly sparklesIcon = Sparkles;
  readonly exportIcon = Download;
  readonly shareIcon = Share2;
  readonly trashIcon = Trash2;
  readonly maximizeIcon = Maximize2;
  readonly minimizeFullscreenIcon = Minimize2;
  readonly centerSplitIcon = Columns2;
  readonly qrCodeIcon = QrCode;
  readonly copyIcon = Copy;
  readonly checkIcon = Check;
  readonly closeIcon = X;
  readonly shieldIcon = ShieldCheck;
  readonly linkIcon = Link2;
  readonly downloadQrIcon = Download;
  readonly viewQrIcon = Eye;
  readonly chevronRightIcon = ChevronRight;
  readonly chevronLeftIcon = ChevronLeft;
  readonly fontIcon = ALargeSmall;
  readonly minusIcon = Minus;
  readonly plusIcon = Plus;

  // Inputs & State
  readonly defaultLens = input<LensTab>('code');
  readonly activeLens = signal<LensTab>('code');
  readonly splitPercent = signal<number>(50); // percentage 20 to 80
  readonly isSplitCentered = computed(() => this.splitPercent() === 50);
  readonly isDragging = signal<boolean>(false);
  readonly isExportMenuOpen = signal<boolean>(false);
  readonly isFontSizeMenuOpen = signal<boolean>(false);
  readonly isFullscreen = signal<boolean>(false);

  // Mobile Drawer State: 'input' = [Input Editor | Rail], 'output' = [Rail | Output Lens]
  readonly mobilePane = signal<'input' | 'output'>('input');

  // 100% Client-Side Share, Zero-Knowledge Short URL & Mobile QR Code State
  readonly isShareMenuOpen = signal<boolean>(false);
  readonly shareAnchor = signal<ShareAnchorRect | null>(null);
  readonly shareTab = signal<ShareTabMode>('direct');
  readonly isQrPreviewOpen = signal<boolean>(false);
  readonly showQrCode = computed(() => this.isQrPreviewOpen());
  readonly isShareCopied = signal<boolean>(false);
  readonly shareData = signal<SharePayloadInfo | null>(null);
  readonly shortShareData = signal<ShortSharePayloadInfo | null>(null);
  readonly isShortLoading = signal<boolean>(false);
  readonly shortError = signal<string | null>(null);
  readonly qrCodeDataUrl = signal<string | null>(null);
  readonly qrCodePngUrl = signal<string | null>(null);
  readonly qrTooLarge = signal<boolean>(false);
  readonly isGeneratingQr = signal<boolean>(false);
  readonly isClearConfirmOpen = signal<boolean>(false);

  private lastShortJsonSnapshot = '';
  private lastQrUrlSnapshot = '';
  private shortGenerationNonce = 0;

  // Active Pane State (for separate Ctrl+F input vs output editor search)
  readonly activePane = signal<'input' | 'output'>('input');

  // References
  readonly containerRef = viewChild<ElementRef<HTMLDivElement>>('panelsContainer');
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  readonly inputEditor = viewChild<MonacoEditorComponent>('inputEditor');
  readonly codeLens = viewChild<CodeLensComponent>('codeLens');
  readonly treeLens = viewChild<TreeLensComponent>('treeLens');
  readonly typeLens = viewChild<TypeLensComponent>('typeLens');
  readonly diffLens = viewChild<DiffLensComponent>('diffLens');

  constructor() {
    if (this.isBrowser) {
      const savedSplit = this.storage.getItem<number>('jsonlens_split_percent', 50);
      this.splitPercent.set(savedSplit);

      const onKeyDown = (e: KeyboardEvent) => {
        const key = e.key.toLowerCase();
        const isAlt = e.altKey && !e.ctrlKey && !e.metaKey;
        const isCtrlOrMeta = (e.ctrlKey || e.metaKey) && !e.altKey;

        // 1. Alt + F (or Shift + Alt + F) -> Format JSON
        if ((isAlt && key === 'f') || (e.altKey && e.shiftKey && key === 'f')) {
          e.preventDefault();
          this.onFormat();
          return;
        }

        // 2. Alt + M -> Minify JSON
        if (isAlt && key === 'm') {
          e.preventDefault();
          this.onMinify();
          return;
        }

        // 3. Alt + R -> Auto-Fix Broken JSON
        if (isAlt && key === 'r') {
          e.preventDefault();
          this.onAutoRepair();
          return;
        }

        // 4. Ctrl + F / Cmd + F -> Find / Filter
        if (isCtrlOrMeta && key === 'f') {
          e.preventDefault();
          this.onTriggerFind();
          return;
        }

        // 5. Escape -> Priority dismiss
        if (e.key === 'Escape') {
          if (this.isClearConfirmOpen()) {
            return;
          }
          if (this.isQrPreviewOpen()) {
            this.closeQrPreview();
          } else if (this.isShareMenuOpen()) {
            this.closeShareMenu();
          } else if (this.isExportMenuOpen()) {
            this.isExportMenuOpen.set(false);
          } else if (this.isFontSizeMenuOpen()) {
            this.isFontSizeMenuOpen.set(false);
          } else {
            const inputHasFind = this.inputEditor()?.isFindWidgetVisible();
            const codeHasFind = this.codeLens()?.isFindWidgetVisible();
            const typeHasFind = this.typeLens()?.isFindWidgetVisible();
            const diffHasFind = this.diffLens()?.isFindWidgetVisible();

            if (inputHasFind || codeHasFind || typeHasFind || diffHasFind) {
              this.inputEditor()?.closeFindWidget();
              this.codeLens()?.closeFindWidget();
              this.typeLens()?.closeFindWidget();
              this.diffLens()?.closeFindWidget();
            } else if (this.isFullscreen()) {
              this.toggleFullscreen();
            }
          }
        }
      };

      window.addEventListener('keydown', onKeyDown, true);
      this.destroyRef.onDestroy(() => window.removeEventListener('keydown', onKeyDown, true));

      const onFullscreenChange = () => {
        const doc = document as Document & { webkitFullscreenElement?: Element };
        const isNativeFs = !!(document.fullscreenElement || doc.webkitFullscreenElement);
        if (!isNativeFs && this.isFullscreen()) {
          this.isFullscreen.set(false);
        }
      };

      document.addEventListener('fullscreenchange', onFullscreenChange);
      document.addEventListener('webkitfullscreenchange', onFullscreenChange);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      });
    }

    effect(() => {
      const def = this.defaultLens();
      if (def !== 'code') {
        this.activeLens.set(def);
      } else if (this.isBrowser) {
        const savedLens = this.storage.getItem<LensTab>('jsonlens_lens_tab', 'code');
        this.activeLens.set(savedLens);
      }
    });

    effect(() => {
      if (this.engine.sharedLinkLoaded()) {
        this.toast.show('Loaded encrypted shared workspace', 'success');
      }
    });

    effect(() => {
      const err = this.engine.sharedLinkError();
      if (err) {
        this.toast.show(err, 'error');
      }
    });
  }

  setActivePane(pane: 'input' | 'output'): void {
    if (this.activePane() !== pane) {
      this.activePane.set(pane);
    }
  }

  toggleMobilePane(): void {
    const next = this.mobilePane() === 'input' ? 'output' : 'input';
    triggerHaptic(12);
    this.mobilePane.set(next);
    this.setActivePane(next);
    this.triggerEditorLayout();
  }

  setMobilePane(pane: 'input' | 'output'): void {
    if (this.mobilePane() !== pane) {
      triggerHaptic(12);
      this.mobilePane.set(pane);
      this.setActivePane(pane);
      this.triggerEditorLayout();
    }
  }

  private triggerEditorLayout(): void {
    if (!this.isBrowser) return;
    // Allow CSS translation to complete, then inform Monaco to recalculate viewport bounds
    window.setTimeout(() => {
      this.inputEditor()?.layout();
      this.codeLens()?.layout();
      this.typeLens()?.layout();
      this.diffLens()?.layout();
    }, 390);
  }

  setLens(lens: LensTab): void {
    this.activePane.set('output');
    this.activeLens.set(lens);
    if (this.isBrowser) {
      this.storage.setItem('jsonlens_lens_tab', lens);
    }
  }

  onFileDropped(content: string): void {
    this.engine.setInput(content);
    this.toast.show('JSON file loaded into editor', 'success');
  }

  onFormat(): void {
    if (!this.engine.isValid()) {
      this.toast.show('Cannot format invalid JSON. Try Auto-Fix first.', 'error');
      return;
    }
    this.engine.format();
    this.toast.show('Formatted successfully', 'success');
  }

  onMinify(): void {
    if (!this.engine.isValid()) {
      this.toast.show('Cannot minify invalid JSON. Try Auto-Fix first.', 'error');
      return;
    }
    this.engine.minify();
    this.toast.show('Minified to single-line JSON', 'success');
  }

  onAutoRepair(): void {
    if (this.engine.rawInput().length >= 250 * 1024 && this.engine.isWorkerAvailable()) {
      this.toast.show('Repairing large JSON in background...', 'info');
      this.engine.autoRepairAsync().then((repaired) => {
        if (repaired) {
          triggerHaptic([8, 30, 12]);
          this.toast.show('JSON syntax automatically repaired!', 'success');
        } else if (this.engine.isValid()) {
          this.toast.show('JSON is already valid, no repairs needed.', 'info');
        } else {
          this.toast.show('Could not automatically repair syntax error.', 'error');
        }
      });
      return;
    }

    const repaired = this.engine.autoRepair();
    if (repaired) {
      triggerHaptic([8, 30, 12]);
      this.toast.show('JSON syntax automatically repaired!', 'success');
    } else {
      if (this.engine.isValid()) {
        this.toast.show('JSON is already valid, no repairs needed.', 'info');
      } else {
        this.toast.show('Could not automatically repair syntax error.', 'error');
      }
    }
  }

  onTriggerFind(): void {
    if (!this.isBrowser) return;

    let targetPane = this.activePane();
    const active = typeof document !== 'undefined' ? document.activeElement : null;

    if (active) {
      const outputPane = document.querySelector('.workspace__pane--output');
      const inputPane = document.querySelector('.workspace__pane--input');
      if (outputPane?.contains(active)) {
        targetPane = 'output';
        this.activePane.set('output');
      } else if (inputPane?.contains(active)) {
        targetPane = 'input';
        this.activePane.set('input');
      }
    }

    const lens = this.activeLens();

    if (targetPane === 'output') {
      // Close input editor find widget so searches remain strictly separate
      if (this.inputEditor()?.isFindWidgetVisible()) {
        this.inputEditor()?.closeFindWidget();
      }

      if (lens === 'code') {
        this.codeLens()?.triggerFind();
      } else if (lens === 'type') {
        this.typeLens()?.triggerFind();
      } else if (lens === 'diff') {
        this.diffLens()?.triggerFind();
      } else if (lens === 'tree') {
        this.treeLens()?.focusSearch();
      }
    } else {
      // Close output editor find widgets so searches remain strictly separate
      if (this.codeLens()?.isFindWidgetVisible()) {
        this.codeLens()?.closeFindWidget();
      }
      if (this.typeLens()?.isFindWidgetVisible()) {
        this.typeLens()?.closeFindWidget();
      }
      if (this.diffLens()?.isFindWidgetVisible()) {
        this.diffLens()?.closeFindWidget();
      }

      this.inputEditor()?.triggerFind();
    }
  }

  toggleExportMenu(): void {
    this.isExportMenuOpen.update((v) => !v);
  }

  toggleFontSizeMenu(): void {
    this.isFontSizeMenuOpen.update((v) => !v);
  }

  onSelectFontSize(size: number): void {
    this.editorSettings.setFontSize(size);
  }

  onTriggerFileInput(): void {
    this.fileInput()?.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.engine.setInput(reader.result);
        this.toast.show(`Loaded ${file.name}`, 'success');
      }
    };
    reader.readAsText(file);
    input.value = '';
  }

  onLoadSample(): void {
    this.engine.loadSample();
    this.diff.loadSample();
    this.toast.show('Loaded sample JSON', 'info');
  }

  onClear(): void {
    const hasPrimaryContent = Boolean(this.engine.rawInput() && this.engine.rawInput().trim() !== '');
    const hasSecondaryContent = Boolean(this.diff.secondaryInput() && this.diff.secondaryInput().trim() !== '');

    if (!hasPrimaryContent && !hasSecondaryContent) {
      this.toast.show('Workspace is already empty', 'info');
      return;
    }

    this.isClearConfirmOpen.set(true);
  }

  onConfirmClear(): void {
    this.isClearConfirmOpen.set(false);
    this.engine.clear();
    this.diff.clearMaster();
    this.toast.show('Workspace completely cleared', 'info');
  }

  onCancelClear(): void {
    this.isClearConfirmOpen.set(false);
  }

  private getActiveShareUrl(): string | null {
    return this.shareTab() === 'short'
      ? (this.shortShareData()?.url ?? null)
      : (this.shareData()?.url ?? null);
  }

  async onToggleShare(event?: Event): Promise<void> {
    event?.stopPropagation();

    if (this.isShareMenuOpen()) {
      this.closeShareMenu();
      return;
    }

    const json = this.engine.rawInput();
    if (!json || json.trim() === '') {
      this.toast.show('Enter JSON before generating a share link', 'info');
      return;
    }

    if (this.isBrowser && event?.currentTarget instanceof HTMLElement) {
      const rect = event.currentTarget.getBoundingClientRect();
      this.shareAnchor.set({
        top: Math.max(12, Math.min(rect.top, window.innerHeight - 360)),
        left: rect.left,
        right: rect.right,
      });
    } else {
      this.shareAnchor.set(null);
    }

    const payload = this.urlShareService.createSharePayload(json);
    this.shareData.set(payload);
    this.shareTab.set('direct');
    this.shortError.set(null);

    if (json !== this.lastShortJsonSnapshot) {
      this.shortGenerationNonce++;
      this.shortShareData.set(null);
      this.isShortLoading.set(false);
    }

    this.isShareCopied.set(false);
    this.isShareMenuOpen.set(true);
    this.isExportMenuOpen.set(false);

    if (this.showQrCode()) {
      await this.generateQrForPayload(payload.url);
    }
  }

  onShareTabChange(tab: ShareTabMode): void {
    this.shareTab.set(tab);
    this.isShareCopied.set(false);

    const activeUrl = this.getActiveShareUrl();
    if (activeUrl && activeUrl !== this.lastQrUrlSnapshot && this.showQrCode()) {
      void this.generateQrForPayload(activeUrl);
    }

    if (tab === 'short' && !this.shortShareData() && !this.isShortLoading()) {
      void this.generateShortShareUrl();
    }
  }

  onRetryShortShare(): void {
    this.shortShareData.set(null);
    void this.generateShortShareUrl();
  }

  private async generateShortShareUrl(): Promise<void> {
    const json = this.engine.rawInput();
    if (!json || json.trim() === '') {
      this.shortError.set('Enter JSON before generating a short URL.');
      return;
    }

    const nonce = ++this.shortGenerationNonce;
    this.isShortLoading.set(true);
    this.shortError.set(null);

    try {
      const shortPayload = await this.urlShareService.createShortSharePayload(json);
      if (nonce !== this.shortGenerationNonce || this.engine.rawInput() !== json) {
        return;
      }
      this.lastShortJsonSnapshot = json;
      this.shortShareData.set(shortPayload);

      if (this.showQrCode() && this.shareTab() === 'short') {
        await this.generateQrForPayload(shortPayload.url);
      }
    } catch (err) {
      if (nonce !== this.shortGenerationNonce) {
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to generate encrypted short URL.';
      this.shortError.set(message);
    } finally {
      if (nonce === this.shortGenerationNonce) {
        this.isShortLoading.set(false);
      }
    }
  }

  closeShareMenu(): void {
    this.isShareMenuOpen.set(false);
  }

  async copyShareUrl(): Promise<void> {
    const activeUrl = this.getActiveShareUrl();
    if (!activeUrl) return;

    const success = await this.exportService.copyToClipboard(activeUrl);
    if (success) {
      triggerHaptic(8);
      this.isShareCopied.set(true);
      this.toast.show(
        this.shareTab() === 'short'
          ? 'Encrypted short URL copied to clipboard!'
          : 'Shareable link copied to clipboard!',
        'success'
      );
      setTimeout(() => this.isShareCopied.set(false), 2500);
    } else {
      this.toast.show('Failed to copy share link', 'error');
    }
  }

  async toggleQrCode(): Promise<void> {
    if (this.isQrPreviewOpen()) {
      this.closeQrPreview();
    } else {
      await this.onViewQr();
    }
  }

  async onViewQr(): Promise<void> {
    this.isQrPreviewOpen.set(true);
    const activeUrl = this.getActiveShareUrl();
    if (activeUrl && (!this.qrCodeDataUrl() || this.lastQrUrlSnapshot !== activeUrl)) {
      await this.generateQrForPayload(activeUrl);
    }
  }

  closeQrPreview(): void {
    this.isQrPreviewOpen.set(false);
  }

  private async generateQrForPayload(url: string): Promise<void> {
    this.isGeneratingQr.set(true);
    try {
      const svgUrl = await this.urlShareService.generateQrCodeDataUrl(url);
      this.qrCodeDataUrl.set(svgUrl);
      const pngUrl = await this.urlShareService.generateQrCodePngDataUrl(url, 512);
      this.qrCodePngUrl.set(pngUrl);
      this.lastQrUrlSnapshot = url;
      this.qrTooLarge.set(false);
    } catch {
      this.qrCodeDataUrl.set(null);
      this.qrCodePngUrl.set(null);
      this.lastQrUrlSnapshot = '';
      this.qrTooLarge.set(true);
    } finally {
      this.isGeneratingQr.set(false);
    }
  }

  async downloadQrImage(): Promise<void> {
    const activeUrl = this.getActiveShareUrl();
    if (activeUrl && (!this.qrCodePngUrl() || this.lastQrUrlSnapshot !== activeUrl)) {
      await this.generateQrForPayload(activeUrl);
    }
    const png = this.qrCodePngUrl();
    if (!png) {
      this.toast.show('QR code image not ready yet', 'info');
      return;
    }
    this.urlShareService.downloadQrCodeImage(png, 'jsonlens-share-qr.png');
    this.toast.show('Downloaded QR Code image (PNG)', 'success');
  }

  onSelectInput(event: MouseEvent): void {
    const input = event.target as HTMLInputElement | null;
    input?.select();
  }

  formatBytes(bytes: number): string {
    return formatBytes(bytes);
  }

  onShare(): void {
    this.onToggleShare();
  }


  async onExport(format: ExportFormat): Promise<void> {
    const raw = this.engine.rawInput();
    const parsed = this.engine.parsedResult();

    if (!raw.trim()) {
      this.toast.show('No JSON content to export', 'info');
      return;
    }

    switch (format) {
      case 'json': {
        const downloaded = this.exportService.downloadJson('document.json', parsed.formatted || raw);
        this.toast.show(
          downloaded ? 'Downloaded document.json' : 'Failed to download document.json',
          downloaded ? 'success' : 'error',
        );
        break;
      }
      case 'pdf': {
        this.toast.show('Preparing vector PDF report...', 'info');
        const ok = await this.exportService.downloadPdf(
          'jsonlens-report.pdf',
          parsed.formatted || raw,
          this.engine.jsonStats(),
        );
        this.toast.show(
          ok ? 'Downloaded jsonlens-report.pdf' : 'Failed to generate PDF report',
          ok ? 'success' : 'error',
        );
        break;
      }
      case 'csv': {
        if (!this.engine.isValid() || parsed.data === null) {
          this.toast.show('Cannot export invalid JSON to CSV', 'error');
          return;
        }
        const downloaded = this.exportService.downloadCsv('data.csv', parsed.data);
        this.toast.show(
          downloaded ? 'Downloaded data.csv' : 'Failed to export data.csv',
          downloaded ? 'success' : 'error',
        );
        break;
      }
      case 'ts':
        break;
    }

    this.isExportMenuOpen.set(false);
  }

  toggleFullscreen(): void {
    const next = !this.isFullscreen();
    this.isFullscreen.set(next);

    if (this.isBrowser) {
      if (next) {
        const docEl = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void>;
        };
        if (docEl.requestFullscreen) {
          docEl.requestFullscreen().catch(() => {});
        } else if (docEl.webkitRequestFullscreen) {
          docEl.webkitRequestFullscreen();
        }
        this.toast.show('Entered Fullscreen (Press Esc to exit)', 'info');
      } else {
        const doc = document as Document & {
          webkitExitFullscreen?: () => Promise<void>;
          webkitFullscreenElement?: Element;
        };
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
          doc.webkitExitFullscreen();
        }
        this.toast.show('Exited Fullscreen', 'info');
      }
    } else {
      if (next) {
        this.toast.show('Entered Fullscreen (Press Esc to exit)', 'info');
      } else {
        this.toast.show('Exited Fullscreen', 'info');
      }
    }
  }

  resetSplit(): void {
    if (this.splitPercent() === 50) {
      this.toast.show('Split is already centered (50/50)', 'info');
      return;
    }
    this.splitPercent.set(50);
    if (this.isBrowser) {
      this.storage.setItem('jsonlens_split_percent', 50);
    }
    this.toast.show('Split reset to center (50/50)', 'success');
  }

  onSplitChange(percent: number): void {
    this.splitPercent.set(percent);
    if (this.isBrowser) {
      this.storage.setItem('jsonlens_split_percent', percent);
    }
  }

  onNavigateDiff(target: DiffNavigationTarget): void {
    if (target.leftLine) {
      this.inputEditor()?.revealLine(target.leftLine);
    }
  }
}
