# Execucao como servico do Windows

O projeto inclui um script PowerShell que instala o client como um servico do Windows usando o [WinSW](https://github.com/winsw/winsw). O servico inicia automaticamente com o Windows, reinicia o processo quando ele falha e grava logs rotativos em `.windows-service/logs`.

## Pre-requisitos

- Windows de 64 bits;
- Node.js e npm disponiveis no `PATH`;
- `.env` criado e configurado a partir de `.env.example`;
- PowerShell executado com uma conta que possa autorizar a solicitacao de administrador.

O servico usa a conta `LocalSystem`. Portanto, `STORAGE_PATH` e o arquivo SQLite indicado por `DATABASE_URL` precisam ser caminhos locais acessiveis por essa conta. Unidades de rede mapeadas para o usuario interativo normalmente nao ficam disponiveis para servicos; nesse caso, use um caminho UNC e configure uma conta de servico com as permissoes apropriadas no painel de Servicos do Windows.

## Instalar

Abra o PowerShell no diretorio do projeto e execute:

```powershell
Copy-Item .env.example .env
# Edite o .env antes de continuar.
npm run service:install
```

Durante a instalacao, o script:

1. instala exatamente as dependencias do `package-lock.json`;
2. gera o Prisma Client e aplica as migracoes pendentes;
3. compila o TypeScript;
4. baixa o WinSW 2.12.0 e confere seu SHA-256;
5. registra e inicia o servico `InfotecStorageClient`.

Para uma instalacao a partir de um artefato ja preparado, sem executar os tres primeiros passos:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\service.ps1 Install -SkipPrepare
```

## Operar e remover

```powershell
npm run service:status
npm run service:restart
npm run service:update
npm run service:stop
npm run service:start
npm run service:uninstall
```

A remocao preserva os arquivos do wrapper e os logs em `.windows-service`. Esse diretorio e local e esta ignorado pelo Git.

Depois de alterar codigo, dependencias ou migracoes, execute `npm run service:update`. O comando para o servico, prepara novamente a aplicacao e a inicia somente se toda a preparacao concluir com sucesso. Alteracoes somente no `.env` exigem apenas `npm run service:restart`.

## Habilitar o healthcheck

Configure um segredo exclusivo do agente em `STORAGE_HEALTH_AUTHORIZATION` no `.env` protegido. No painel administrativo, configure o mesmo valor no token do armazenamento correspondente e aplique a configuração. O `files-service` envia esse valor no cabeçalho `Authorization` pela rede privada do agente. A sonda responde em `GET /api/health` e verifica a leitura do SQLite e do diretório configurado pelo processo Windows. O resultado não contém o caminho nem os dados locais.

Atualize primeiro um agente de homologação e confira o painel. A atualização preserva o SQLite, o diretório de armazenamento e a instalação do WinSW. Os agentes sem a sonda habilitada aparecem como **Não verificado** até a atualização e a configuração do segredo.

## Diagnosticar falhas na inicialização do Windows

Se o client funcionar ao clicar em **Iniciar** no painel Serviços, confira o que aconteceu no último boot. Use o nome interno do serviço registrado na máquina caso ele seja diferente do padrão.

```powershell
$serviceName = 'InfotecStorageClient'
$service = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
if (-not $service) { throw "Serviço '$serviceName' não encontrado." }
$service | Select-Object Name, DisplayName, State, StartMode, StartName, DelayedAutoStart
sc.exe qfailure $serviceName

$boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
Get-WinEvent -FilterHashtable @{
    LogName = 'System'
    ProviderName = 'Service Control Manager'
    StartTime = $boot
} -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -like "*$serviceName*" -or $_.Message -like "*$($service.DisplayName)*" } |
    Select-Object TimeCreated, Id, Message
```

Compare os horários com os arquivos `*.wrapper.log` e `*.err.log` em `.windows-service/logs`. Se aparecer `EADDRINUSE`, identifique qual processo ocupou a porta configurada em `LISTEN_PORT` (padrão `3001`). Se o Windows registrar timeout no início do serviço, **Automático (Atraso na Inicialização)** pode ajudar a evitar a disputa por recursos durante o boot. A opção passa a valer no próximo boot. [Documentação da Microsoft](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/ns-winsvc-service_delayed_auto_start_info)

Depois de corrigir a causa, confirme em uma reinicialização programada que o serviço fica em `Running` e que o client atende no endereço e na porta configurados antes de qualquer início manual.

## Falha do WinSW durante a rotação de logs

O instalador usa `roll-by-size`, com limiar de 10 MiB e `keepFiles` igual a 14. O WinSW 2.12 pode encerrar com `System.ObjectDisposedException` em `RollingSizeTimeLogAppender.CopyStreamWithRotation` quando configurado com `roll-by-size-time`. A falha aparece no log Aplicativo do Windows, na origem `.NET Runtime`, seguida da interrupção do serviço. [Relato do WinSW](https://github.com/winsw/winsw/issues/1016)

Em uma instalação existente com essa falha, guarde uma cópia protegida do XML do serviço, ajuste o bloco `<log>` para rotação por tamanho e mantenha os valores de `sizeThreshold` e `keepFiles`. Remova desse bloco `pattern` e `autoRollAtTime`. Reinicie o serviço em uma janela de manutenção e confira que ele atende no endereço e na porta configurados. A atualização normal do aplicativo não regrava o XML do serviço.
