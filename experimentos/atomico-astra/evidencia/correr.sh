while [ $(wc -l < llamadas.jsonl) -lt 64 ]; do sleep 2; done
sleep 1
python3 auditar.py g > gemma.log
python3 auditar.py d > deepseek.log
