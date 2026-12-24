from auditar import *
if __name__=='__main__':
 with ThreadPoolExecutor(3) as ex:list(ex.map(auditar,[('d',i) for i in range(1,65) if f'd{i:02}' not in prev]))
