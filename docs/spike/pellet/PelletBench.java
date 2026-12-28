import java.io.BufferedWriter;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryPoolMXBean;
import java.lang.management.MemoryType;
import java.lang.ref.Reference;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.apache.jena.ontology.OntModel;
import org.apache.jena.rdf.model.Model;
import org.apache.jena.rdf.model.ModelFactory;
import org.apache.jena.rdf.model.Property;
import org.apache.jena.rdf.model.RDFNode;
import org.apache.jena.rdf.model.Statement;
import org.apache.jena.rdf.model.StmtIterator;
import org.apache.jena.riot.RDFDataMgr;

import openllet.jena.PelletInfGraph;
import openllet.jena.PelletReasonerFactory;

/**
 * M5 对照实验：把本体、SWRL 规则和客户实例装进 Jena 的 OntModel，挂上 Openllet（Pellet 的社区分支），
 * 做一次推理，取出所有 suitableFor 结论，记录各阶段耗时和内存。
 *
 * 用法：java -cp 'lib/*:classes' PelletBench <tbox.ttl> <rules.ttl> <abox.nt> <结果文件>
 * 超时：-Dbench.timeoutSec=秒数（默认 1200），到时打印已到达的阶段并退出（退出码 124）。
 */
public class PelletBench {
  static final String NS = "https://example.org/bank-marketing#";
  static final long T0 = System.nanoTime();
  static volatile String phase = "start";

  static double secs(long from) { return Math.round((System.nanoTime() - from) / 1e6) / 1000.0; }

  /** 各堆内存池峰值之和：实际同时占用的上界。 */
  static long peakHeapMb() {
    long s = 0;
    for (MemoryPoolMXBean p : ManagementFactory.getMemoryPoolMXBeans()) if (p.getType() == MemoryType.HEAP) s += p.getPeakUsage().getUsed();
    return s >> 20;
  }

  public static void main(String[] a) throws Exception {
    final long limit = Long.parseLong(System.getProperty("bench.timeoutSec", "1200"));
    Thread wd = new Thread(() -> {
      try { Thread.sleep(limit * 1000L); } catch (InterruptedException e) { return; }
      System.out.println("{\"timeout\":true,\"phase\":\"" + phase + "\",\"elapsed_s\":" + secs(T0) + ",\"peak_heap_mb\":" + peakHeapMb() + "}");
      System.out.flush();
      Runtime.getRuntime().halt(124);
    });
    wd.setDaemon(true);
    wd.start();

    StringBuilder js = new StringBuilder("{");
    try {
      phase = "load";
      long t = System.nanoTime();
      Model base = ModelFactory.createDefaultModel();
      RDFDataMgr.read(base, a[0]);
      RDFDataMgr.read(base, a[1]);
      RDFDataMgr.read(base, a[2]);
      js.append("\"triples\":").append(base.size()).append(",\"load_s\":").append(secs(t));

      phase = "prepare";
      t = System.nanoTime();
      OntModel m = ModelFactory.createOntologyModel(PelletReasonerFactory.THE_SPEC, base);
      PelletInfGraph g = (PelletInfGraph) m.getGraph();
      g.prepare();
      js.append(",\"prepare_s\":").append(secs(t));
      js.append(",\"individuals\":").append(g.getKB().getIndividuals().size());
      js.append(",\"rules\":").append(g.getKB().getRules().size());

      phase = "consistency";
      t = System.nanoTime();
      boolean ok = g.isConsistent();
      js.append(",\"consistency_s\":").append(secs(t)).append(",\"consistent\":").append(ok);

      phase = "query";
      t = System.nanoTime();
      Property p = m.getProperty(NS + "suitableFor");
      long n = 0;
      try (BufferedWriter w = Files.newBufferedWriter(Paths.get(a[3]), StandardCharsets.UTF_8)) {
        StmtIterator it = m.listStatements(null, p, (RDFNode) null);
        while (it.hasNext()) {
          Statement s = it.next();
          String su = s.getSubject().getURI();
          String ou = s.getObject().asResource().getURI();
          w.write(su.substring(su.lastIndexOf('/') + 1));
          w.write('\t');
          w.write(ou.substring(ou.indexOf('#') + 1));
          w.write('\n');
          n++;
        }
      }
      js.append(",\"query_s\":").append(secs(t)).append(",\"pairs\":").append(n);

      phase = "done";
      long peak = peakHeapMb();
      System.gc();
      Runtime rt = Runtime.getRuntime();
      long live = (rt.totalMemory() - rt.freeMemory()) >> 20;
      Reference.reachabilityFence(m);
      js.append(",\"total_s\":").append(secs(T0)).append(",\"peak_heap_mb\":").append(peak).append(",\"live_heap_after_gc_mb\":").append(live);
    } catch (Throwable e) {
      if (js.length() > 1) js.append(',');
      js.append("\"error\":\"").append(String.valueOf(e).replace('"', '\'').replace('\n', ' ')).append("\",\"phase\":\"").append(phase).append("\",\"elapsed_s\":").append(secs(T0));
    }
    js.append("}");
    System.out.println(js);
    System.out.flush();
    Runtime.getRuntime().halt(0);
  }
}
