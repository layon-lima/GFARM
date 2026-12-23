import { useRef, useState } from 'react';
import { api } from '@/api/apiClient';
import { estoqueApi } from '@/api/estoqueClient';
import { useToast } from '@/components/ui/use-toast';
import { invalidateEstoque } from '@/lib/useEntidades';
import { lerArquivoNfe } from '@/lib/lerArquivoNfe';
import { prepararEntrada } from '@/lib/conferenciaMovimentosNfe';

export function useNfeImport({ onImported }) {
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState(null);
  const busy = useRef(false);
  const { toast } = useToast();

  function aguardar(valor) {
    busy.current = valor;
    setImporting(valor);
  }

  async function processFile(file, count = 1) {
    if (!file || busy.current || preview) return;
    aguardar(true);
    try {
      if (count !== 1) throw new Error('Solte uma única nota por vez.');
      setPreview(await lerArquivoNfe(file));
    } catch (err) {
      toast({ title: 'Não foi possível abrir a nota', description: err.message, variant: 'destructive' });
    } finally {
      aguardar(false);
    }
  }

  async function confirm(linhas, cabecalho) {
    if (!preview || busy.current) return;
    aguardar(true);
    try {
      const selecionados = linhas.filter(l => !l.edicao.ignorar);
      if (!selecionados.length) throw new Error('Selecione pelo menos um item para receber.');
      const itens = selecionados.map(prepararEntrada);
      const chave = cabecalho.chave.trim();
      const numero = cabecalho.nNF.trim();
      const fornecedor = cabecalho.emitente.trim();
      if (chave) {
        const ativos = await estoqueApi.buscarDocumentos({
          referencia_externa: chave, tipo_movimento: 'ENTRADA_COMPRA', status: 'contabilizado', limit: 10,
        });
        if (ativos.some(d => ['nfe', 'nfe_manual', 'controles_recebimentos'].includes(d.origem_modulo))) {
          throw new Error('Esta chave já tem entrada no estoque. Confira Movimentos e Recebimentos antes de continuar.');
        }
      }
      const ignorados = linhas.filter(l => l.edicao.ignorar).map(l => l.item.nItem);
      const observacao = [`NF-e ${numero}`, preview.serie && `Série ${preview.serie}`, fornecedor,
        preview.dhEmi?.slice(0, 10), preview.formato,
        ignorados.length && `Itens ignorados: ${ignorados.join(', ')}`,
      ].filter(Boolean).join(' | ');
      await estoqueApi.movimentar({
        tipo_movimento: 'ENTRADA_COMPRA', origem_modulo: 'nfe',
        documento_origem_id: chave || `${numero}:${fornecedor}`.slice(0, 100),
        referencia_externa: chave || numero, observacao, itens,
      });

      // O documento já existe. Falhas de cadastro não podem sugerir um segundo lançamento.
      setPreview(null);
      let pendencias = 0;
      for (const { produto, edicao, item, conferencia } of selecionados) {
        const dados = {};
        for (const campo of ['maquina_id', 'gaveta_id', 'codigo_referencia']) {
          const valor = edicao[campo];
          if (valor && valor !== produto[campo]) dados[campo] = valor;
        }
        if (conferencia.padrao == null && edicao.fator) {
          dados.unidade_alt = item.uCom;
          dados.fator_conversao = conferencia.fator;
        }
        if (Object.keys(dados).length) {
          try { await api.entities.Produto.update(produto.id, dados); }
          catch { pendencias++; }
        }
      }
      invalidateEstoque();
      onImported?.();
      toast({
        title: `NF-e ${numero} · entrada registrada`,
        description: pendencias ? 'O estoque já foi atualizado. Revise os dados de cadastro que não foram salvos.' :
          `${itens.length} item(ns) no estoque${ignorados.length ? ` e ${ignorados.length} ignorado(s)` : ''}.`,
      });
    } catch (err) {
      toast({ title: 'Confira a entrada da NF-e', description: err.message, variant: 'destructive' });
    } finally {
      aguardar(false);
    }
  }

  return { importing, preview, processFile, confirm, close: () => { if (!busy.current) setPreview(null); } };
}
