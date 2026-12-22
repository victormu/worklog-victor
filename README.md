# Worklog

Desktop app (Windows + macOS) para registrar horas por empresa e gerar invoices em USD,
no mesmo formato da planilha "Hours & Invoices".

- **Timer** com início/parada; o tempo é salvo pelo horário de início, então sobrevive a fechar o app.
- **Esqueci de marcar:** dias úteis sem registro aparecem no Timer; clique para lançar.
  Timer ligado mais de 10h pede ajuste antes de salvar.
- **Empresas:** taxa/hora, moeda, mínimo semanal, ciclo semanal ou quinzenal, prefixo e número do invoice.
- **Invoice:** cobra `max(horas trabalhadas, mínimo)` por semana; Imprimir/PDF e exportar CSV.

**Google Sheets (opcional):** em Perfil > Google Sheets o app gera um Apps Script ([ui/apps-script.gs](ui/apps-script.gs))
para colar na sua planilha e implantar como App da Web. A planilha vira o banco (abas Hours, Clients, Profile, Meta);
dá pra editar à mão. Regra de conflito: vence a cópia mais recente inteira (app ou planilha), checada ao abrir o app
e ao clicar no status de sincronização. Cada salvamento no app envia para a planilha.

Dados locais ficam em `worklog.json` na pasta de dados do app
(Windows: `%APPDATA%\studio.victorferreira.worklog`, macOS: `~/Library/Application Support/studio.victorferreira.worklog`).
Um `.bak` da versão anterior é mantido a cada gravação.

## Desenvolvimento

```
npm install
npm run dev        # abre o app
npm run build      # gera instalador (.msi/.exe no Windows, .dmg/.app no macOS)
cargo test --manifest-path src-tauri/Cargo.toml
```

Stack: Tauri 2 (Rust) + HTML/CSS/JS sem framework em `ui/`. O vidro usa Mica/Acrylic (Windows 11)
e NSVisualEffectView (macOS) atrás de painéis com `backdrop-filter`.

As interações de vidro (lente da navegação, botões, seletor, "deslize para parar", avisos, janelas) vêm do
[Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) (MIT, cópia sem alterações em `glass/kit/`).
`glass/islands.tsx` troca os controles HTML marcados com `data-island` por componentes React; `npm run glass`
gera `ui/glass.js` e `ui/glass.css` (roda sozinho no `dev` e no `build`). Se essa camada falhar, os controles HTML continuam funcionando.

## Atualizações automáticas

O app procura atualização ao abrir e a cada 6h (GitHub Releases, `latest.json`) e mostra um botão
na barra lateral; um clique baixa, confere a assinatura, instala e reinicia. Dados e conexão com a
planilha são mantidos.

Para publicar uma versão: suba o número em `package.json`, `src-tauri/Cargo.toml` e
`src-tauri/tauri.conf.json`, faça commit e crie a tag:

```
git tag v0.3.0 && git push origin v0.3.0
gh release create v0.3.0 --title "Worklog v0.3.0" --notes "..." --verify-tag
```

O `gh release create` logo após a tag é necessário: nesta conta o token do Actions consegue enviar
arquivos para uma release, mas o GitHub recusa que ele crie a release ("Resource not accessible by
integration"). O build leva ~10 min até a etapa de envio, então dá tempo.

A chave privada de assinatura fica em `~/.tauri/worklog.key` (senha em `worklog.key.password`) e nos
secrets do repo. **Guarde um backup**: sem ela, os apps instalados não aceitam novas versões.

## Build para Mac

O instalador macOS precisa ser gerado num Mac ou pelo GitHub Actions
(`.github/workflows/build.yml`: rode manualmente em Actions e baixe o `.dmg` em Artifacts,
ou crie uma tag `v*` para gerar um release rascunho). O app tem só assinatura ad-hoc, sem notarização:
no primeiro uso o macOS bloqueia; vá em Ajustes do Sistema > Privacidade e Segurança > "Abrir Mesmo Assim",
ou rode `xattr -cr /Applications/Worklog.app` no Terminal.

![Tema claro](docs/tema-claro.jpg)
![Tema escuro](docs/tema-escuro.jpg)

