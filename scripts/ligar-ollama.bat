@echo off
REM Liga o tunel do ngrok para o Ollama ficar acessivel pelo Supabase.
REM 1) O aplicativo do Ollama precisa estar aberto (icone na bandeja do Windows).
REM 2) Troque SEU-DOMINIO pelo dominio estatico gratuito que o ngrok te deu.
REM Deixe esta janela aberta enquanto quiser que o site gere respostas.
ngrok http 11434 --url=SEU-DOMINIO.ngrok-free.app --host-header="localhost:11434"
pause
