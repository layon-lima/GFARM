import {
  LogOut,
  MoreHorizontal,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router-dom';

import GfarmMark from '@/components/GfarmMark';
import { useAuth } from '@/lib/AuthContext';
import { offlineEvent,connectionWeak } from '@/lib/mobileOfflineStore';
import { inventoryStatus } from '@/lib/inventoryOffline';

function inicialDoUsuario(user) {
  const nome =
    user?.display_name ||
    user?.nome ||
    user?.username ||
    user?.email ||
    'U';

  return String(nome).trim().charAt(0).toUpperCase() || 'U';
}

export default function MobileHeader() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const [sync,setSync]=useState({pending:0,errors:0,offline:false});
  useEffect(()=>{let active=true;const refresh=()=>inventoryStatus(user.id).then(s=>{if(active)setSync({...s,offline:connectionWeak()});}).catch(()=>{if(active)setSync(s=>({...s,offline:connectionWeak()}));});refresh();for(const event of [offlineEvent,'online','offline'])window.addEventListener(event,refresh);return()=>{active=false;for(const event of [offlineEvent,'online','offline'])window.removeEventListener(event,refresh);};},[user.id]);

  useEffect(() => {
    if (!open) return undefined;

    const fecharFora = (event) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', fecharFora);

    return () => {
      document.removeEventListener('pointerdown', fecharFora);
    };
  }, [open]);

  const irParaMais = () => {
    setOpen(false);
    navigate('/mais');
  };

  const sair = () => {
    setOpen(false);
    logout();
  };

  return (
    <header className="mobile-app-header">
      <div className="mobile-app-header__brand">
        <div className="mobile-app-header__mark">
          <GfarmMark className="h-full w-full object-contain" />
        </div>

        <div className="min-w-0">
          <div className="mobile-app-header__farm">
            GFARM · Gestão de Estoque
          </div>
          {(sync.offline||sync.pending>0)&&<div role="status" className="text-[10px] opacity-90">{sync.offline?'Offline':'Sincronizando'}{sync.pending?' · '+sync.pending+' inventário(s)':''}{sync.errors?' · '+sync.errors+' conflito(s)':''}</div>}
        </div>
      </div>

      <div
        ref={menuRef}
        className="mobile-app-header__menu-wrap"
      >
        <button
          type="button"
          className="mobile-app-header__profile"
          onClick={() => setOpen((value) => !value)}
          aria-label="Abrir opções do usuário"
          aria-expanded={open}
        >
          {inicialDoUsuario(user)}
        </button>

        {open ? (
          <div className="mobile-app-header__menu">
            <div className="mobile-app-header__menu-head">
              <strong>
                {user?.display_name ||
                  user?.nome ||
                  user?.username ||
                  'Usuário'}
              </strong>

              {user?.email ? (
                <span>{user.email}</span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={irParaMais}
            >
              <MoreHorizontal className="h-4 w-4" />
              <span>Mais opções</span>
            </button>

            <button
              type="button"
              className="is-danger"
              onClick={sair}
            >
              <LogOut className="h-4 w-4" />
              <span>Sair</span>
            </button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
