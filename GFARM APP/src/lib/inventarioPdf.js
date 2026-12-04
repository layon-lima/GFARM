import { jsPDF } from 'jspdf';
import { inventoryQty, inventoryDiff } from '@/components/inventario/InventarioTabela';

export function exportarInventarioPDF({inventario,rows,reference,concluido=false}){
  const pdf=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
  const margin=12,width=273,bottom=195,cols=[90,69,38,38,38];
  let y;
  const fmt=v=>String(v??'—').replace(/[\u0000-\u001f]/g,' ');
  function header(){
    pdf.setTextColor(25,46,48);pdf.setFont('helvetica','bold');pdf.setFontSize(15);
    pdf.text('GFARM | Inventário físico',margin,16);
    pdf.setFont('helvetica','normal');pdf.setFontSize(9);
    pdf.text(fmt(inventario?.numero)+'  |  '+(concluido?'Concluído':'Em contagem')+'  |  '+rows.length+' produtos',margin,22);
    pdf.text(fmt(reference)+'  |  Emitido em '+new Date().toLocaleString('pt-BR'),margin,27);
    y=31;
    pdf.setFillColor(230,239,239);pdf.setDrawColor(204,216,216);pdf.setLineWidth(.18);
    let x=margin;
    pdf.setFont('helvetica','bold');pdf.setFontSize(9);
    ['Nome do produto','Depósito','Quantidade contada','Quantidade atual','Diferença'].forEach((t,i)=>{
      pdf.rect(x,y,cols[i],7,'FD');pdf.text(t,i<2?x+2:x+cols[i]-2,y+4.8,{align:i<2?'left':'right'});x+=cols[i];
    });y+=7;
  }
  header();
  for(const [index,row] of rows.entries()){
    pdf.setFont('helvetica','normal');pdf.setFontSize(8.5);
    const values=[fmt(row.nome),fmt(row.deposito),inventoryQty(row.qtd_contada,row.unidade),inventoryQty(row.qtd_sistema,row.unidade),inventoryDiff(row.divergencia,row.unidade)];
    const lines=values.map((v,i)=>pdf.splitTextToSize(v,cols[i]-4));
    const h=Math.max(6,lines.reduce((m,a)=>Math.max(m,a.length),1)*3.7+3);
    if(y+h>bottom){pdf.addPage();header();pdf.setFont('helvetica','normal');pdf.setFontSize(8.5);}
    let x=margin;
    pdf.setDrawColor(213,222,222);
    lines.forEach((a,i)=>{
      pdf.setFillColor(...(index%2?[247,250,250]:[255,255,255]));
      pdf.rect(x,y,cols[i],h,'FD');
      pdf.setTextColor(...(i===4&&row.divergencia!=null&&Math.abs(row.divergencia)>=.0001?(row.divergencia<0?[166,38,53]:[20,110,77]):[35,49,52]));
      pdf.text(a,i<2?x+2:x+cols[i]-2,y+4,{align:i<2?'left':'right',lineHeightFactor:1.2});
      x+=cols[i];
    });y+=h;
  }
  const n=pdf.getNumberOfPages();
  for(let i=1;i<=n;i++){pdf.setPage(i);pdf.setFont('helvetica','normal');pdf.setFontSize(8);pdf.setTextColor(95,110,110);pdf.text('GFARM · '+fmt(inventario?.numero),margin,202);pdf.text('Página '+i+' de '+n,margin+width,202,{align:'right'});}
  pdf.save('Inventario-'+String(inventario?.numero||'documento').replace(/[^a-zA-Z0-9_-]/g,'-')+'.pdf');
}
