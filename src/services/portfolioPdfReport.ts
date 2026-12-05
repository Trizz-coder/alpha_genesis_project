import { jsPDF } from 'jspdf';
import type { WalletAddresses } from '../components/AlphaGenesisMultiChainWallet';
import {
  CryptoAppState,
  CryptoSymbol,
  MarketAsset,
} from '../engine/cryptoPlatformSimulator';

interface ExportPortfolioPdfParams {
  cryptoState: CryptoAppState;
  markets: MarketAsset[];
  walletAddresses?: WalletAddresses | null;
}

function formatUsd(val: number, decimals = 2): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatQty(val: number): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  });
}

export function buildPortfolioSummaryPdf({
  cryptoState,
  markets,
  walletAddresses = null,
}: ExportPortfolioPdfParams): { doc: jsPDF; fileName: string } {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'letter',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const now = new Date();
  const dateStamp = now.toISOString().slice(0, 10);
  const generatedLabel = now.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });

  const marketBySym = new Map(markets.map((m) => [m.symbol, m]));
  const assetRows = (Object.keys(cryptoState.balances) as CryptoSymbol[])
    .map((symbol) => {
      const quantity = cryptoState.balances[symbol] || 0;
      const market = marketBySym.get(symbol);
      const unitPrice = market?.priceUsd ?? 0;
      const valueUsd = quantity * unitPrice;
      const note = cryptoState.assetNotes?.[symbol]?.trim() || '';
      return {
        symbol,
        name: market?.name || symbol,
        chain: market?.chain || 'Multi-Chain',
        quantity,
        unitPrice,
        valueUsd,
        note,
      };
    })
    .sort((a, b) => b.valueUsd - a.valueUsd);

  const totalCryptoUsd = assetRows.reduce((sum, r) => sum + r.valueUsd, 0);
  const fiatUsd = Math.max(0, Number(cryptoState.fiatUsdBalance || 0));
  const totalPortfolioUsd = totalCryptoUsd + fiatUsd;

  let y = 0;

  const ensureSpace = (neededPt: number) => {
    if (y + neededPt > pageHeight - 54) {
      doc.addPage();
      y = 44;
    }
  };

  // Top Header Band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 84, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('ALPHA GENESIS', margin, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Multi-Chain Portfolio Holdings & Asset Notes Summary', margin, 52);

  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Generated: ${generatedLabel}`, pageWidth - margin, 34, { align: 'right' });
  doc.text(
    walletAddresses ? 'Balance Mode: Demo (Wallet Connected)' : 'Balance Mode: Demo (Simulated)',
    pageWidth - margin,
    50,
    { align: 'right' }
  );

  y = 104;

  // Summary Metric Boxes
  const cardGap = 10;
  const cardWidth = (contentWidth - cardGap * 2) / 3;
  const summaryCards = [
    { label: 'CRYPTO HOLDINGS', value: formatUsd(totalCryptoUsd) },
    { label: 'USD CASH (DEMO)', value: formatUsd(fiatUsd) },
    { label: 'TOTAL PORTFOLIO VALUE', value: formatUsd(totalPortfolioUsd) },
  ];

  summaryCards.forEach((card, idx) => {
    const x = margin + idx * (cardWidth + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, cardWidth, 52, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, x + 10, y + 18);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(card.value, x + 10, y + 38);
  });

  y += 74;

  // Section 1: Holdings Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Asset Holdings Breakdown', margin, y);
  y += 10;

  const colX = {
    symbol: margin + 8,
    name: margin + 62,
    qty: margin + 275,
    price: margin + 365,
    value: margin + 462,
    share: pageWidth - margin - 8,
  };

  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, 22, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageWidth - margin, y);
    doc.line(margin, y + 22, pageWidth - margin, y + 22);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text('SYMBOL', colX.symbol, y + 14);
    doc.text('ASSET / NETWORK', colX.name, y + 14);
    doc.text('QUANTITY', colX.qty, y + 14, { align: 'right' });
    doc.text('UNIT PRICE', colX.price, y + 14, { align: 'right' });
    doc.text('VALUE (USD)', colX.value, y + 14, { align: 'right' });
    doc.text('ALLOC %', colX.share, y + 14, { align: 'right' });
    y += 22;
  };

  drawTableHeader();

  assetRows.forEach((row) => {
    const sharePct = totalPortfolioUsd > 0 ? (row.valueUsd / totalPortfolioUsd) * 100 : 0;
    const noteLines = row.note
      ? doc.splitTextToSize(`Note: ${row.note}`, contentWidth - 24)
      : [];
    const rowHeight = 24 + (noteLines.length > 0 ? noteLines.length * 10 + 6 : 0);

    if (y + rowHeight > pageHeight - 58) {
      doc.addPage();
      y = 44;
      drawTableHeader();
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(row.symbol, colX.symbol, y + 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(`${row.name} (${row.chain})`, colX.name, y + 15);

    doc.text(formatQty(row.quantity), colX.qty, y + 15, { align: 'right' });
    doc.text(formatUsd(row.unitPrice, row.symbol === 'USDC' ? 4 : 2), colX.price, y + 15, {
      align: 'right',
    });
    doc.setFont('helvetica', 'bold');
    doc.text(formatUsd(row.valueUsd), colX.value, y + 15, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.text(`${sharePct.toFixed(2)}%`, colX.share, y + 15, { align: 'right' });

    if (noteLines.length > 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(noteLines, colX.symbol + 8, y + 27);
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
    y += rowHeight;
  });

  // USD Cash row
  ensureSpace(50);
  const cashSharePct = totalPortfolioUsd > 0 ? (fiatUsd / totalPortfolioUsd) * 100 : 0;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('USD', colX.symbol, y + 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('USD Cash (Demo)', colX.name, y + 15);
  doc.text(formatUsd(fiatUsd).replace('$', ''), colX.qty, y + 15, { align: 'right' });
  doc.text('$1.00', colX.price, y + 15, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.text(formatUsd(fiatUsd), colX.value, y + 15, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`${cashSharePct.toFixed(2)}%`, colX.share, y + 15, { align: 'right' });
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y + 24, pageWidth - margin, y + 24);
  y += 24;

  // Total row
  doc.setFillColor(248, 250, 252);
  doc.rect(margin, y, contentWidth, 24, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TOTAL', colX.symbol, y + 16);
  doc.text('Crypto Holdings + Demo USD Cash', colX.name, y + 16);
  doc.text(formatUsd(totalPortfolioUsd), colX.value, y + 16, { align: 'right' });
  doc.text(totalPortfolioUsd > 0 ? '100.00%' : '0.00%', colX.share, y + 16, { align: 'right' });
  doc.setDrawColor(148, 163, 184);
  doc.line(margin, y + 24, pageWidth - margin, y + 24);
  y += 42;

  // Section 2: Dedicated Asset Notes & Descriptions
  const annotatedAssets = assetRows.filter((r) => r.note.length > 0);
  ensureSpace(48);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Attached Asset Notes & Descriptions', margin, y);
  y += 14;

  if (annotatedAssets.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('No custom asset notes were attached at the time of export.', margin, y);
    y += 20;
  } else {
    annotatedAssets.forEach((asset) => {
      const lines = doc.splitTextToSize(asset.note, contentWidth - 20);
      const boxHeight = 20 + lines.length * 11 + 8;
      ensureSpace(boxHeight + 6);

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(margin, y, contentWidth, boxHeight, 3, 3, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`${asset.symbol} · ${asset.name}`, margin + 10, y + 14);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(lines, margin + 10, y + 27);

      y += boxHeight + 6;
    });
  }

  // Optional Section 3: Connected Multi-Chain Receiving Addresses
  if (walletAddresses) {
    ensureSpace(105);
    y += 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Connected Multi-Chain Receiving Addresses', margin, y);
    y += 14;

    const addressLines = [
      `Bitcoin (BIP84): ${walletAddresses.bitcoin.address}`,
      `Ethereum / EVM (BIP44): ${walletAddresses.ethereum.address}`,
      `Solana (Ed25519): ${walletAddresses.solana.address}`,
      `Polkadot (sr25519): ${walletAddresses.polkadot.address}`,
      `Cosmos Hub (BIP44): ${walletAddresses.cosmos.address}`,
      `Alpha Genesis Zone: ${walletAddresses.alpha.address}`,
    ];

    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    addressLines.forEach((line) => {
      ensureSpace(14);
      doc.text(line, margin, y);
      y += 13;
    });
  }

  // Footers on every page
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 36, pageWidth - margin, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Alpha Genesis · AGW price is app-assigned and pegged to ETH. Balances reflect current local/synced demo ledger.',
      margin,
      pageHeight - 22
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 22, {
      align: 'right',
    });
  }

  return {
    doc,
    fileName: `alpha-genesis-portfolio-report-${dateStamp}.pdf`,
  };
}

export function downloadPortfolioSummaryPdf(params: ExportPortfolioPdfParams): string {
  const { doc, fileName } = buildPortfolioSummaryPdf(params);
  doc.save(fileName);
  return fileName;
}
